import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { Alert, Platform } from 'react-native';
import type { Participant, Room } from 'livekit-client';
import { api } from './api';
import { enterRoom, leaveRoom, onRoomData } from './callRoom';
import { audioSession, getLk, lkReady, lkUnavailable, playRemoteAudio, warmLk, type TrackRef } from './lk';
import {
  bindSystemCalls,
  sysActive,
  sysAnswer,
  sysConnected,
  sysDrop,
  sysIncoming,
  sysMute,
  sysOutgoing,
  sysSetServerId,
  sysSpeaker,
} from './syscall';
import type { Call, CallStatus } from './types';
import { socket } from './ws';

// Звонки через LiveKit (SFU), контракт — docs/API.md «Звонки». Сервер заводит звонок, выдаёт токен
// комнаты и рассылает события по сокету мессенджера (call_incoming / call_updated / call_ended) и
// пушем; голос и видео идут через LiveKit. Звонок в приложении один: входящий, пока идёт другой,
// не показываем — сервер сам отметит его пропущенным.

const BASE = '/messenger/api/calls';
const OVER: CallStatus[] = ['ended', 'missed', 'declined', 'cancelled'];
export const isOver = (c: Pick<Call, 'status'>) => OVER.includes(c.status);
// вызов гасит сервер (CALL_RING_TIMEOUT, 45 с) — это на случай, если событие потерялось
const RING_MS = 60_000;
const ENDED_MS = 1500; // сколько показывать «Звонок завершён»

type Joined = { call: Call; token: string; url: string };
export type CallTarget = { user_id: number } | { chat_id: number };
/** Кого показывать, пока сервер не ответил: имя и аватар с экрана, откуда позвонили. */
export type CallHint = { name: string; avatar?: string | null };

export type CallPhase = 'idle' | 'incoming' | 'outgoing' | 'connecting' | 'connected' | 'ended';
export type Tile = {
  key: string;
  id: number;
  name: string;
  avatar: string;
  local: boolean;
  speaking: boolean;
  micOn: boolean;
  video: TrackRef | null;
};
export type CallState = {
  phase: CallPhase;
  call: Call | null;
  hint: CallHint | null;
  /** когда соединились — для таймера */
  startedAt: number | null;
  muted: boolean;
  camera: boolean;
  /** фронтальная камера */
  front: boolean;
  speaker: boolean;
  /** связь с LiveKit пропала, SDK переподключается */
  reconnecting: boolean;
  /** итог звонка — на экране «Звонок завершён» */
  reason: string | null;
  /** участники в комнате, я — первый */
  tiles: Tile[];
  /** входящий показан системным экраном (CallKit / Telecom) — он и звонит, свой рингтон молчит */
  system: boolean;
};

const IDLE: CallState = {
  phase: 'idle',
  call: null,
  hint: null,
  startedAt: null,
  muted: false,
  camera: false,
  front: true,
  speaker: false,
  reconnecting: false,
  reason: null,
  tiles: [],
  system: false,
};
let state = IDLE;
const subs = new Set<() => void>();
const set = (patch: Partial<CallState>) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useCall = () => useSyncExternalStore(subscribe, () => state);
export const getCall = () => state;

export const callsAvailable = () => lkReady;
export const isCallActive = () => state.phase !== 'idle' && state.phase !== 'ended';

let myId = 0;
export const getMyCallId = () => myId;
export const isMine = (c: Call) => c.created_by.id === myId;
/** Я ведущий: создал звонок или назначен host. */
export const isHost = (c: Call) => isMine(c) || c.participants.some((p) => p.id === myId && p.role === 'host');

/** Кто на экране звонка: собеседник личного звонка или название группы/конференции. */
export function callFace(s: Pick<CallState, 'call' | 'hint'>) {
  const c = s.call;
  if (!c) return { id: 0, name: s.hint?.name || 'Звонок', avatar: s.hint?.avatar ?? '', group: false };
  if (c.kind === 'direct') {
    // звонил я — собеседник среди участников, иначе — звонивший (так верно и до startCallService)
    const o = (isMine(c) && c.participants.find((p) => p.id !== c.created_by.id)) || c.created_by;
    return { id: o.id, name: o.name, avatar: o.avatar_thumb_url || s.hint?.avatar || '', group: false };
  }
  return { id: c.chat_id ?? 0, name: c.title || (c.kind === 'conference' ? 'Конференция' : 'Групповой звонок'), avatar: '', group: true };
}

// ---------- сервис: события сокета ----------

let unsub: (() => void) | null = null;

/** Слушать звонки — пока есть сессия (CallHost). */
export function startCallService(userId: number) {
  if (unsub && myId === userId) return;
  // только прежний сервис (другой пользователь/сервер): входящий, открытый пушем до старта, не сбрасываем
  if (unsub) stopCallService();
  myId = userId;
  unsub = socket.subscribe(onEvent);
  // кнопки системного экрана; «Принять», нажатое до входа (холодный старт), придёт сейчас
  bindSystemCalls({
    answer: answerFromSystem,
    end: (id) => {
      if (id ? state.call?.id !== id : state.phase !== 'outgoing') return;
      if (state.phase === 'incoming') declineCall();
      else hangup();
    },
    mute: (m) => {
      if (m !== state.muted && isCallActive()) toggleMute();
    },
  });
}

export function stopCallService() {
  bindSystemCalls(null);
  unsub?.();
  unsub = null;
  // выход или смена сервера посреди звонка — собеседник не должен ждать в тишине
  if (isCallActive()) hangup();
  finish(null);
  myId = 0;
}

function onEvent(e: any) {
  if (e?.type === 'resync') return void resync();
  const c: Call | undefined = e?.call;
  if (!c?.id) return;
  if (e.type === 'call_incoming') return ring(c);
  if (c.id !== state.call?.id || !isCallActive()) return; // уже положили трубку — итог на экране свой
  if (e.type === 'call_ended' || isOver(c)) ended(c);
  else if (e.type === 'call_updated') update(c);
}

/** Входящий: экран поверх приложения. Повтор события и мои же звонки с другого устройства — мимо. */
function ring(c: Call) {
  if (state.call?.id === c.id) return update(c);
  if (!lkReady || isMine(c) || isCallActive() || isOver(c) || c.status === 'scheduled' || c.my_state !== 'invited') return;
  begin({ phase: 'incoming', call: c, camera: c.video, speaker: c.video });
  arm(RING_MS, () => finish(null, 'unanswered'));
  // сокет обогнал пуш (или пуша нет — iOS без VoIP-пуша): системный экран показываем сами
  sysIncoming(c, callFace({ call: c, hint: null }).name).then((ok) => {
    if (ok && state.call?.id === c.id && state.phase === 'incoming') set({ system: true });
  });
}

/** «Принять» на системном экране — в т.ч. когда приложение было убито и ещё не знает о звонке. */
async function answerFromSystem(id: string) {
  warmLk(); // трубку уже сняли — готовим звук, не дожидаясь сервера
  if (state.call?.id === id) {
    if (state.phase === 'incoming') acceptCall();
    return;
  }
  if (isCallActive()) return void sysDrop('failed'); // ponytail: второй звонок во время разговора не берём
  try {
    const { call } = await api<{ call: Call }>(`${BASE}/${id}/`);
    if (isCallActive()) return;
    if (isOver(call) || call.my_state !== 'invited') return void sysDrop(isOver(call) ? 'remoteEnded' : 'answeredElsewhere');
    begin({ phase: 'incoming', call, camera: call.video, speaker: call.video, system: true });
    acceptCall();
  } catch {
    sysDrop('failed');
  }
}

function update(c: Call) {
  // ответили или отклонили на другом моём устройстве — здесь перестаём звонить
  if (state.phase === 'incoming' && c.my_state !== 'invited') return finish(null, c.my_state === 'declined' ? 'declinedElsewhere' : 'answeredElsewhere');
  set({ call: c });
  if (state.phase === 'outgoing' && c.status === 'active') connected();
  else rebuild(); // имена участников
}

function ended(c: Call) {
  const quiet = state.phase === 'incoming'; // не взяли — молча убираем экран входящего
  set({ call: c });
  finish(quiet ? null : endReason(c));
}

const endReason = (c: Call) =>
  c.status === 'declined' ? 'Звонок отклонён' : c.status === 'missed' ? 'Нет ответа' : c.status === 'cancelled' ? 'Звонок отменён' : 'Звонок завершён';

/** После обрыва сокета или возврата из фона: звонок мог кончиться, а входящий — начаться. */
async function resync() {
  const id = state.call?.id;
  try {
    if (id && isCallActive()) {
      const { call } = await api<{ call: Call }>(`${BASE}/${id}/`);
      if (state.call?.id !== id) return;
      if (isOver(call)) ended(call);
      else update(call);
    } else if (!isCallActive() && lkReady) {
      // открыли приложение, пока звонят: пуш пришёл, а сокет спал. Групповой звонок и конференция
      // звонят в статусе 'active' — их тоже ловим; повторного звона нет: через CALL_RING_TIMEOUT
      // сервер переводит невзявших из 'invited' в 'missed'. Условия — те же, что в ring().
      const { calls } = await api<{ calls: Call[] }>(`${BASE}/history/`, { query: { limit: 3 } });
      const c = calls.find((x) => !isOver(x) && x.status !== 'scheduled' && x.my_state === 'invited' && !isMine(x));
      if (c) ring(c);
    }
  } catch {}
}

/** Нажали на пуш о звонке: ещё звонят — экран входящего, иначе — история звонков. */
export async function openCallFromPush(id: string) {
  if (state.call?.id === id) {
    if (state.phase !== 'incoming') router.navigate('/call');
    return;
  }
  try {
    const { call } = await api<{ call: Call }>(`${BASE}/${id}/`);
    if (!isOver(call) && call.my_state === 'invited' && !isCallActive()) return ring(call);
  } catch {}
  router.navigate('/calls');
}

/** Пуш о звонке, пока приложение открыто: сокет мог не довезти событие. */
export async function onCallPush(id: string, cancel: boolean) {
  if (state.call?.id === id) return void resync();
  if (cancel || isCallActive()) return;
  try {
    ring((await api<{ call: Call }>(`${BASE}/${id}/`)).call);
  } catch {}
}

// ---------- звонок ----------

let room: Room | null = null;
let audioOn = false;
let seq = 0; // номер звонка: ответ, пришедший после «положить трубку», его не воскрешает
let timer: ReturnType<typeof setTimeout> | undefined;
const arm = (ms: number, fn: () => void) => {
  clearTimeout(timer);
  timer = setTimeout(fn, ms);
};

function begin(patch: Partial<CallState>) {
  clearTimeout(timer);
  seq++;
  set({ ...IDLE, ...patch });
  // Библиотеку обычно уже загрузил warmUp; звонок в первые секунды после запуска — сначала экран, потом
  // она. На iOS — сразу: WebRTC должен быть готов раньше, чем CallKit включит звук.
  if (Platform.OS === 'ios') warmLk();
  else setTimeout(warmLk, 300);
}

function canCall() {
  if (lkReady) return true;
  Alert.alert('Звонки недоступны', lkUnavailable);
  return false;
}

const post = (c: Call | null, action: string) => {
  if (c) api(`${BASE}/${c.id}/${action}/`, { method: 'POST' }).catch(() => {});
};

/** Позвонить человеку ({user_id}) или в группу ({chat_id}). */
export async function startCall(target: CallTarget, video = false, hint?: CallHint) {
  if (!canCall()) return;
  if (isCallActive()) {
    router.navigate('/call');
    return;
  }
  begin({ phase: 'outgoing', hint: hint ?? null, camera: video, speaker: video });
  sysOutgoing(hint?.name || 'Звонок', video);
  router.navigate('/call');
  const my = seq;
  try {
    const j = await api<Joined>(`${BASE}/start/`, { json: { ...target, video } });
    if (my !== seq) return post(j.call, isMine(j.call) && j.call.status === 'ringing' ? 'cancel' : 'leave'); // пока ждали, положили трубку
    sysSetServerId(j.call.id);
    set({ call: j.call });
    arm(RING_MS, () => hangup('Нет ответа'));
    await connectRoom(j, my);
  } catch (e: any) {
    if (my === seq) finish(e?.message || 'Не удалось позвонить');
  }
}

export async function acceptCall() {
  const c = state.call;
  if (!c || state.phase !== 'incoming') return;
  clearTimeout(timer);
  set({ phase: 'connecting' });
  sysAnswer(); // ответили в приложении — система перестаёт звонить
  router.navigate('/call');
  await enter(`${BASE}/${c.id}/accept/`);
}

/** Войти в идущий групповой звонок или конференцию (в т.ч. по ссылке). false — войти нельзя. */
export function joinCall(id: string, hint?: CallHint): boolean {
  if (!canCall()) return false;
  if (state.call?.id === id && isCallActive()) return true;
  if (isCallActive()) {
    Alert.alert('Идёт другой звонок', 'Сначала завершите текущий.');
    return false;
  }
  begin({ phase: 'connecting', hint: hint ?? null });
  sysOutgoing(hint?.name || 'Звонок', false);
  sysSetServerId(id);
  enter(`${BASE}/${id}/join/`);
  return true;
}

async function enter(path: string) {
  const my = seq;
  try {
    const j = await api<Joined>(path, { method: 'POST' });
    if (my !== seq) return post(j.call, 'leave');
    set({ call: j.call, camera: j.call.video, speaker: j.call.video });
    await connectRoom(j, my);
    if (my === seq) connected();
  } catch (e: any) {
    if (my === seq) finish(e?.message || 'Не удалось подключиться');
  }
}

/** Положить трубку: звонящий до ответа — отменяет вызов, иначе — выходит (личный звонок кончается). */
export function hangup(reason = 'Звонок завершён') {
  const c = state.call;
  if (state.phase === 'incoming') return declineCall();
  if (!isCallActive()) return;
  // сервер ещё не ответил на start — startCall отменит сам, увидев сменившийся seq
  post(c, c && state.phase === 'outgoing' && c.status === 'ringing' && isMine(c) ? 'cancel' : 'leave');
  finish(reason);
}

export function declineCall() {
  post(state.call, 'decline');
  finish(null);
}

/** Ведущий завершает звонок для всех. */
export function endForAll() {
  post(state.call, 'end');
  finish('Звонок завершён');
}

export async function invite(userIds: number[]) {
  const c = state.call;
  if (!c || !userIds.length) return;
  try {
    const r = await api<{ call: Call }>(`${BASE}/${c.id}/invite/`, { json: { user_ids: userIds } });
    if (state.call?.id === c.id) update(r.call);
  } catch (e: any) {
    Alert.alert('Не удалось пригласить', e?.message);
  }
}

function connected() {
  clearTimeout(timer);
  const t = state.call?.started_at ? Date.parse(state.call.started_at) : NaN;
  // время сервера, но не в будущем: часы телефона могут спешить или отставать
  const at = state.startedAt ?? (Number.isFinite(t) ? Math.min(t, Date.now()) : Date.now());
  set({ phase: 'connected', startedAt: at });
  sysConnected();
}

async function connectRoom(j: Joined, my: number) {
  const LK = getLk();
  audioOn = true;
  const system = sysActive();
  await audioSession.start(state.speaker, system);
  if (system && state.speaker) sysSpeaker(true);
  if (my !== seq) return;
  const r = new LK.Room({ adaptiveStream: true, dynacast: true });
  room = r; // до connect: «положить трубку» во время входа закроет и её
  bind(r);
  await r.connect(j.url, j.token);
  if (my !== seq) return;
  if (j.call.kind !== 'direct') enterRoom(j.call.id, r, j.call.kind === 'conference' && isHost(j.call));
  if (Platform.OS === 'web') r.startAudio().catch(() => {}); // автовоспроизведение — после жеста «Позвонить»/«Принять»
  // отказ в доступе не роняет звонок: слушать можно и без микрофона
  try {
    await r.localParticipant.setMicrophoneEnabled(!state.muted);
  } catch {
    set({ muted: true });
    Alert.alert('Нет доступа к микрофону', 'Разрешите доступ к микрофону в настройках — сейчас вас не слышно.');
  }
  if (state.camera) await cameraOn(r);
  if (my !== seq) return;
  if (r.remoteParticipants.size && state.phase === 'outgoing') connected();
  rebuild();
}

async function cameraOn(r: Room) {
  try {
    await r.localParticipant.setCameraEnabled(true, { facingMode: state.front ? 'user' : 'environment' });
  } catch {
    set({ camera: false });
    Alert.alert('Нет доступа к камере', 'Разрешите доступ к камере в настройках.');
  }
}

function bind(r: Room) {
  const E = getLk().RoomEvent;
  const re = () => {
    if (room === r) rebuild();
  };
  [
    E.ParticipantConnected,
    E.ParticipantDisconnected,
    E.TrackSubscribed,
    E.TrackUnsubscribed,
    E.TrackMuted,
    E.TrackUnmuted,
    E.LocalTrackPublished,
    E.LocalTrackUnpublished,
    E.ActiveSpeakersChanged,
  ].forEach((ev) => r.on(ev, re));
  r.on(E.DataReceived, (payload, from, _kind, topic) => {
    if (room === r) onRoomData(payload, from, topic);
  });
  r.on(E.TrackSubscribed, (t) => playRemoteAudio(t, true));
  r.on(E.TrackUnsubscribed, (t) => playRemoteAudio(t, false));
  // собеседник вошёл в комнату — разговор начался, даже если call_updated потерялся
  r.on(E.ParticipantConnected, () => {
    if (room === r && state.phase === 'outgoing') connected();
  });
  r.on(E.Reconnecting, () => {
    if (room === r) set({ reconnecting: true });
  });
  r.on(E.Reconnected, () => {
    if (room === r) set({ reconnecting: false });
  });
  r.on(E.Disconnected, (why) => {
    if (room !== r) return;
    const D = getLk().DisconnectReason;
    // комнату удалил сервер — звонок кончился; тот же пользователь вошёл с другого устройства — разговор там
    finish(why === D.ROOM_DELETED ? 'Звонок завершён' : why === D.DUPLICATE_IDENTITY ? 'Звонок продолжен на другом устройстве' : 'Связь прервалась');
  });
}

const metaAvatar = (meta?: string) => {
  try {
    return String(JSON.parse(meta || '{}').avatar || '');
  } catch {
    return '';
  }
};

function tileOf(p: Participant, local: boolean): Tile {
  const cam = getLk().Track.Source.Camera;
  const pub = p.getTrackPublication(cam);
  const id = Number(p.identity) || 0; // у гостя без входа — «guest-…»
  const known = state.call?.participants.find((x) => x.id === id);
  return {
    key: p.identity,
    id,
    name: local ? 'Вы' : p.name || known?.name || 'Участник',
    avatar: metaAvatar(p.metadata) || known?.avatar_thumb_url || '',
    local,
    speaking: p.isSpeaking,
    micOn: p.isMicrophoneEnabled,
    video: pub?.track && !pub.isMuted ? { participant: p, publication: pub, source: cam } : null,
  };
}

function rebuild() {
  const r = room;
  if (!r) return;
  set({ tiles: [tileOf(r.localParticipant, true), ...[...r.remoteParticipants.values()].map((p) => tileOf(p, false))] });
}

/** sys — почему кончился, для системного экрана (iOS пишет его в «Недавние»). */
function finish(reason: string | null, sys: Parameters<typeof sysDrop>[0] = 'remoteEnded') {
  seq++;
  clearTimeout(timer);
  sysDrop(sys);
  const r = room;
  room = null;
  leaveRoom();
  if (r) {
    r.removeAllListeners();
    r.disconnect().catch(() => {});
  }
  if (audioOn) {
    audioOn = false;
    audioSession.stop();
  }
  if (!reason) {
    set(IDLE);
    return;
  }
  set({ phase: 'ended', reason, reconnecting: false, tiles: [] });
  arm(ENDED_MS, () => set(IDLE));
}

// ---------- кнопки экрана звонка ----------

export async function toggleMute() {
  const muted = !state.muted;
  set({ muted });
  sysMute(muted);
  try {
    await room?.localParticipant.setMicrophoneEnabled(!muted);
  } catch {
    set({ muted: true });
  }
}

export async function toggleCamera() {
  const camera = !state.camera;
  if (camera && !state.speaker) toggleSpeaker(); // видео — на громкую связь, как у Telegram
  set({ camera });
  const r = room;
  if (!r) return; // включится при входе в комнату
  if (camera) await cameraOn(r);
  else await r.localParticipant.setCameraEnabled(false).catch(() => {});
}

export async function flipCamera() {
  const front = !state.front;
  set({ front });
  const t = room?.localParticipant.getTrackPublication(getLk().Track.Source.Camera)?.track;
  await t?.restartTrack({ facingMode: front ? 'user' : 'environment' }).catch(() => set({ front: !front }));
}

export function toggleSpeaker() {
  const speaker = !state.speaker;
  set({ speaker });
  if (!sysSpeaker(speaker) && audioOn) audioSession.setSpeaker(speaker);
}
