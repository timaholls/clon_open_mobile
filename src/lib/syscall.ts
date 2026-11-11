import type { Call } from './types';

// Браузер: системного экрана звонка нет, звонит свой (CallHost). Телефон — syscall.native.ts.

type Handlers = { answer(id: string): void; end(id: string): void; mute(muted: boolean): void };
export const sysAvailable = false;
export const bindSystemCalls = (_h: Handlers | null) => {};
export const sysIncoming = async (_c: Call, _name: string) => false;
export const sysOutgoing = (_name: string, _video: boolean) => {};
export const sysSetServerId = (_id: string) => {};
export const sysAnswer = async () => {};
export const sysConnected = async () => {};
export const sysDrop = async (_reason?: 'remoteEnded' | 'answeredElsewhere' | 'declinedElsewhere' | 'unanswered' | 'failed' | 'unknown') => {};
export const sysMute = (_muted: boolean) => {};
export const sysSpeaker = (_on: boolean) => false;
export const sysActive = () => false;
export const sysVoipToken = (_onToken: (t: string) => void) => {};
