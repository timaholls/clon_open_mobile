import { useSyncExternalStore } from 'react';
import type { Participant, Room } from 'livekit-client';
import { api } from './api';

// Внутри группового звонка и конференции (сервер: messenger/call_room.py): общий чат и гости без входа.
// Чат: сообщение сохраняет сервер, остальным его рассылает отправитель каналом данных LiveKit
// (topic «chat»). Гостей видит и впускает только организатор конференции.

const BASE = '/messenger/api/calls';
export type CallMessage = { id: number; text: string; created_at: string; author: { id: number | null; identity: string; name: string; guest: boolean } };
export type Guest = { id: string; name: string; state: 'waiting' | 'admitted' | 'denied' };
type State = {
  callId: string | null;
  messages: CallMessage[];
  loaded: boolean;
  unread: number;
  /** последнее непрочитанное — плашкой поверх звонка */
  toast: CallMessage | null;
  /** ждут в зале ожидания */
  waiting: Guest[];
  guestLink: string;
};
const EMPTY: State = { callId: null, messages: [], loaded: false, unread: 0, toast: null, waiting: [], guestLink: '' };
let state = EMPTY;
let room: Room | null = null;
let open = false;
let poll: ReturnType<typeof setInterval> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useCallRoom = () => useSyncExternalStore(subscribe, () => state);

/** Без повторов и по порядку: история и живое приходят наперегонки. */
export const mergeMessages = (a: CallMessage[], b: CallMessage[]) => {
  const byId = new Map(a.map((m) => [m.id, m]));
  b.forEach((m) => byId.has(m.id) || byId.set(m.id, m));
  return [...byId.values()].sort((x, y) => x.id - y.id);
};

/** Вошли в комнату группового звонка; host — организатор конференции (следит за залом ожидания). */
export function enterRoom(callId: string, r: Room, host: boolean) {
  leaveRoom();
  room = r;
  set({ callId });
  api<{ messages: CallMessage[] }>(`${BASE}/${callId}/chat/`)
    .then((x) => state.callId === callId && set({ messages: mergeMessages(x.messages, state.messages), loaded: true }))
    .catch(() => state.callId === callId && set({ loaded: true })); // чат не открылся — звонок от этого не страдает
  if (!host) return;
  loadGuests();
  poll = setInterval(loadGuests, 4000); // событий о гостях сервер не шлёт
}
export function leaveRoom() {
  clearInterval(poll);
  clearTimeout(toastTimer);
  room = null;
  open = false;
  if (state !== EMPTY) {
    state = EMPTY;
    subs.forEach((f) => f());
  }
}

/** Данные из комнаты LiveKit. */
export function onRoomData(payload: Uint8Array, from: Participant | undefined, topic: string | undefined) {
  if (topic !== 'chat' || !state.callId) return;
  let m: CallMessage | undefined;
  try {
    m = JSON.parse(new TextDecoder().decode(payload)).m;
  } catch {
    return;
  }
  if (!m || typeof m.text !== 'string' || typeof m.id !== 'number' || state.messages.some((x) => x.id === m.id)) return;
  // имя — от LiveKit (подписано токеном), а не из присланного: подделать автора нельзя
  const author = from ? { ...m.author, identity: from.identity, name: from.name || 'Участник' } : m.author;
  const msg = { ...m, author };
  set({ messages: mergeMessages(state.messages, [msg]), ...(open ? null : { unread: state.unread + 1, toast: msg }) });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => set({ toast: null }), 4000);
}

export async function sendCallMessage(text: string) {
  const { callId } = state;
  if (!callId) return;
  const { message } = await api<{ message: CallMessage }>(`${BASE}/${callId}/chat/`, { json: { text } });
  if (state.callId !== callId) return;
  set({ messages: mergeMessages(state.messages, [message]) });
  room?.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ m: message })), { reliable: true, topic: 'chat' }).catch(() => {});
}
export function setCallChatOpen(v: boolean) {
  open = v;
  if (v) set({ unread: 0, toast: null });
}

async function loadGuests() {
  const { callId } = state;
  if (!callId) return;
  await api<{ link: string; guests: Guest[] }>(`${BASE}/${callId}/guests/`)
    .then((r) => {
      if (state.callId !== callId) return;
      const waiting = r.guests.filter((g) => g.state === 'waiting');
      const same = waiting.length === state.waiting.length && waiting.every((g, i) => g.id === state.waiting[i].id);
      if (!same || r.link !== state.guestLink) set({ waiting, guestLink: r.link });
    })
    .catch(() => {}); // следующая попытка — через 4 с
}
export async function decideGuest(id: string, action: 'admit' | 'deny') {
  const { callId } = state;
  if (!callId) return;
  await api(`${BASE}/${callId}/guests/${encodeURIComponent(id)}/${action}/`, { json: {} });
  if (state.callId === callId) set({ waiting: state.waiting.filter((g) => g.id !== id) });
}
