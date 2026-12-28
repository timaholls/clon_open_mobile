import { useSyncExternalStore } from 'react';
import { ApiError, api } from './api';

// «Чаты подразделения» (сервер: timesheet/lines.py): линии, на которых я сегодня по графику, и обращения
// в них. Обращение — обычная группа; в общем списке чатов её нет, поэтому живёт отдельно.

export type LineThread = {
  chat_id: number;
  title: string;
  client: { id: number; name: string; avatar_url?: string; avatar_thumb_url?: string };
  last: { text: string; at: string; by_staff: boolean; sender: string };
  /** сколько сообщений ждёт ответа */
  waiting: number;
};
export type Line = {
  key: string;
  subdivision: { id: number; name: string };
  department: { id: number; name: string } | null;
  title: string;
  full_title: string;
  waiting: number;
  threads: LineThread[];
};
/** Раздел «Подразделения» в поиске: куда можно написать. */
export type FoundLines = {
  subdivision: { id: number; name: string };
  /** я в этом подразделении — есть общая беседа */
  shared_chat: boolean;
  lines: { department: { id: number; name: string } | null; title: string; on_shift: number; mine: boolean }[];
};
export type LineAddress = { subdivision: number; department?: number | null; shared?: boolean };

type State = { lines: Line[]; waiting: number; loaded: boolean; error: string | null };
const EMPTY: State = { lines: [], waiting: 0, loaded: false, error: null };
let state = EMPTY;
let gen = 0;
const subs = new Set<() => void>();
const set = (s: State) => {
  state = s;
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useLines = () => useSyncExternalStore(subscribe, () => state);

export async function loadLines() {
  const g = ++gen;
  try {
    const r = await api<{ lines: Line[]; waiting: number }>('/messenger/api/lines/');
    if (g === gen) set({ lines: r.lines ?? [], waiting: r.waiting ?? 0, loaded: true, error: null });
  } catch (e: any) {
    // сервер без подразделений отвечает 404 — блока просто нет
    if (g === gen) set(e instanceof ApiError && e.status === 404 ? { ...EMPTY, loaded: true } : { ...state, error: e.message });
  }
}
export function resetLines() {
  gen++;
  set(EMPTY);
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** Сообщение из обращения, где я сотрудник линии: обновить блок, а не общий список. true — обработано. */
export function lineMessage(chatId: number, clientId: number | null | undefined, myId: number): boolean {
  const known = state.lines.some((l) => l.threads.some((t) => t.chat_id === chatId));
  if (!known && !(clientId && clientId !== myId)) return false;
  refreshLinesSoon();
  return true;
}
/** Пачка событий — один запрос. */
export function refreshLinesSoon() {
  clearTimeout(timer);
  timer = setTimeout(loadLines, 400);
}

/** chat_id: null — обращения ещё нет, его создаст первое сообщение (sendToLine). */
export const openLine = (a: LineAddress) =>
  api<{ chat_id: number | null; title: string }>('/messenger/api/lines/open/', {
    json: a.shared ? { subdivision_id: a.subdivision, department_id: null, shared: true } : { subdivision_id: a.subdivision, department_id: a.department ?? null },
  });
export const sendToLine = (a: LineAddress, content: string, nonce: string) =>
  api<{ message: { chat_id?: number } }>('/messenger/api/send-message/', {
    json: {
      content,
      client_nonce: nonce,
      line_subdivision_id: a.subdivision,
      ...(a.department ? { line_department_id: a.department } : null),
      ...(a.shared ? { line_shared: true } : null),
    },
  });
