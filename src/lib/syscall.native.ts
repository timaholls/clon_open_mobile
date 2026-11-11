import { requireOptionalNativeModule } from 'expo';
import type * as CallsApi from 'expo-callkit-telecom';
import { Platform } from 'react-native';
import type { Call } from './types';

// Системный экран звонка: CallKit (iOS) и Core-Telecom (Android) через expo-callkit-telecom.
// Звонок, пришедший пушем на свёрнутое или убитое приложение, модуль показывает сам (нативно
// разбирает FCM data / VoIP push, docs/API.md «Системный экран звонка»); здесь — то же для звонков,
// о которых узнали сокетом, исходящие (иначе на iOS не будет звука: модуль включает WebRTC «ручной
// звук», и включает его только CallKit) и связь кнопок системы со стором звонка (calls.ts).
// В Expo Go модуля нет — всё молча выключено, звонит свой экран.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const C: typeof CallsApi | null = requireOptionalNativeModule('ExpoCallKitTelecom') ? require('expo-callkit-telecom') : null;
export const sysAvailable = !!C;

type Handlers = {
  /** нажали «Принять» на системном экране (id звонка на сервере) */
  answer(id: string): void;
  /** нажали «Отклонить» / «Завершить» на системном экране ('' — исходящий без id сервера) */
  end(id: string): void;
  mute(muted: boolean): void;
};
let h: Handlers | null = null;
// события до входа в аккаунт (холодный старт по «Принять») ждут, пока calls.ts не подпишется
const early: (() => void)[] = [];
const emit = (f: (h: Handlers) => void) => (h ? f(h) : early.push(() => h && f(h)));

/** calls.ts подписывается, когда есть сессия (startCallService), и отписывается при выходе. */
export function bindSystemCalls(handlers: Handlers | null) {
  h = handlers;
  if (h) early.splice(0).forEach((f) => f());
}

// текущая системная сессия: одна, как и звонок в приложении
let cur: { serverId: string; id: Promise<string | null>; requestId?: string; incoming: boolean } | null = null;

const serverIdOf = (s: CallsApi.CallSession | null | undefined) => s?.incomingCallEvent?.serverCallId ?? '';
const declineUrl = (s: CallsApi.CallSession | undefined) => {
  const u = s?.incomingCallEvent?.metadata?.decline_url;
  return typeof u === 'string' && u.startsWith('https://') ? u : '';
};

if (C) {
  C.addCallAnsweredListener(async ({ id, requestId }) => {
    const s = await C.getActiveCallSession().catch(() => null);
    const serverId = serverIdOf(s) || (cur?.serverId ?? '');
    if (!serverId) return;
    if (!cur || cur.serverId !== serverId) cur = { serverId, id: Promise.resolve(id), incoming: true };
    cur.requestId = requestId;
    emit((x) => x.answer(serverId));
  });
  C.addCallEndedListener(({ session }) => {
    const serverId = serverIdOf(session) || (cur?.serverId ?? '');
    if (cur?.serverId === serverId) cur = null;
    // отклонили, не ответив: ссылка из пуша работает без сессии (заблокированный iOS не даёт
    // прочитать куку из хранилища); calls.ts всё равно пошлёт decline — сервер повтор переживёт
    const url = session.origin === 'incoming' && !session.connectedAt ? declineUrl(session) : '';
    if (url) fetch(url, { method: 'POST' }).catch(() => {});
    emit((x) => x.end(serverId)); // '' — исходящий, на который сервер ещё не ответил
  });
  C.addSetMutedActionListener(({ isMuted }) => emit((x) => x.mute(isMuted)));
}

/** Показать входящий системным экраном (если его ещё не показал пуш). */
export async function sysIncoming(c: Call, callerName: string): Promise<boolean> {
  if (!C) return false;
  const s = await C.getActiveCallSession().catch(() => null);
  if (s) {
    // этот звонок уже показал пуш — запоминаем; чужой системный звонок не трогаем
    if (serverIdOf(s) !== c.id) return false;
    cur = { serverId: c.id, id: Promise.resolve(s.id), incoming: true };
    return true;
  }
  try {
    await C.reportIncomingCall({
      eventId: `call-${c.id}`,
      serverCallId: c.id,
      hasVideo: c.video,
      caller: { id: String(c.created_by.id), displayName: callerName },
    });
  } catch {
    return false;
  }
  const after = await C.getActiveCallSession().catch(() => null);
  cur = { serverId: c.id, id: Promise.resolve(after?.id ?? null), incoming: true };
  return true;
}

/** Исходящий или вход в групповой звонок / конференцию: системный «идёт звонок». */
export function sysOutgoing(name: string, video: boolean) {
  if (!C) return;
  cur = {
    serverId: '',
    id: C.startOutgoingCall({ id: name, displayName: name }, { hasVideo: video }).catch(() => null),
    incoming: false,
  };
}

/** Сервер завёл звонок — запоминаем его id (нужен, чтобы понять, какой звонок сбросили). */
export function sysSetServerId(serverId: string) {
  if (cur && !cur.incoming) cur.serverId = serverId;
}

/** Ответили на входящий в приложении (а не на системном экране). */
export async function sysAnswer() {
  const id = await cur?.id;
  if (C && id && !cur?.requestId) C.answerCall(id).catch(() => {});
}

/** Соединились с комнатой. */
export async function sysConnected() {
  const c = cur;
  const id = await c?.id;
  if (!C || !c || !id) return;
  if (!c.incoming) C.reportOutgoingCallConnected(id).catch(() => {});
  else if (c.requestId) C.fulfillIncomingCallConnected(c.requestId).catch(() => {});
}

/** Звонок кончился в приложении (положили трубку, сервер завершил, ответили на другом устройстве). */
export async function sysDrop(reason: CallsApi.CallEndedReason = 'remoteEnded') {
  const c = cur;
  cur = null;
  const id = await c?.id;
  if (C && id) C.reportCallEnded(id, reason).catch(() => {});
}

export function sysMute(muted: boolean) {
  cur?.id.then((id) => {
    if (id) C?.setMuted(id, muted).catch(() => {});
  });
}

/** Громкая связь через систему; false — системного звонка нет, переключает LiveKit. */
export function sysSpeaker(on: boolean): boolean {
  if (!C || !cur) return false;
  C.setAudioSessionPortOverride(on);
  return true;
}

export const sysActive = () => !!cur;

/** VoIP-токен iOS (PushKit) — для звонков на заблокированный экран. На Android звонки идут по FCM. */
export function sysVoipToken(onToken: (t: string) => void) {
  if (!C || Platform.OS !== 'ios') return;
  C.registerVoIPPush();
  const t = C.getVoIPPushToken();
  if (t?.type === 'APNS_VOIP') onToken(t.token);
  C.addVoIPPushTokenUpdatedListener((e) => e.type === 'APNS_VOIP' && e.token && onToken(e.token));
}
