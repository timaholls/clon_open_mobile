import { useSyncExternalStore } from 'react';
import { ApiError, api } from './api';

// Уведомления под колокольчиком (сервер: messenger/notices.py): отчёты, Академия, конференции. Это
// личные чаты со служебными отправителями, но в списке чатов их нет — только здесь.

export type Notice = {
  id: number;
  chat_id: number;
  sender: string;
  text: string;
  url: string | null;
  file: { name: string; url: string } | null;
  created_at: string;
  is_read: boolean;
};
type State = { items: Notice[]; unread: number; hasMore: boolean; loaded: boolean; error: string | null; available: boolean };
const EMPTY: State = { items: [], unread: 0, hasMore: false, loaded: false, error: null, available: false };
let state = EMPTY;
let gen = 0;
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
export const useNotices = () => useSyncExternalStore(subscribe, () => state);

const BASE = '/messenger/api/notices';
const marked = new Set<number>();
type Page = { items: Notice[]; has_more: boolean; unread: number };

export async function loadNotices(older = false) {
  const g = ++gen;
  const before = older ? state.items[state.items.length - 1]?.id : undefined;
  try {
    const r = await api<Page>(`${BASE}/`, { query: { before_id: before } });
    if (g !== gen) return;
    set({ items: before ? [...state.items, ...r.items] : r.items, unread: r.unread, hasMore: r.has_more, loaded: true, error: null, available: true });
  } catch (e: any) {
    if (g !== gen) return;
    // сервер без колокольчика — кнопки нет, служебные чаты по-старому в списке
    if (e instanceof ApiError && e.status === 404) set({ ...EMPTY, loaded: true });
    else set({ error: e.message });
  }
}

/** Показанные — прочитаны. Точка у непрочитанных остаётся до закрытия экрана: видно, что нового. */
export async function markNoticesRead() {
  // уже отправленные пропускаем: сервер берёт не больше 50 за раз, и до следующих очередь не дошла бы
  const ids = state.items.filter((n) => !n.is_read && !marked.has(n.id)).map((n) => n.id).slice(0, 50);
  if (!ids.length) return;
  ids.forEach((id) => marked.add(id));
  await api<{ unread: number }>(`${BASE}/read/`, { json: { ids } })
    .then((r) => set({ unread: r.unread }))
    .catch(() => ids.forEach((id) => marked.delete(id)));
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function refreshNoticesSoon() {
  clearTimeout(timer);
  timer = setTimeout(loadNotices, 400);
}
export function resetNotices() {
  gen++;
  marked.clear();
  set(EMPTY);
}

/** Текст без строки с адресом («Открыть: https://…» или голый адрес): вместо неё — кнопка «Перейти». */
export function noticeText(text: string, url: string | null): string {
  if (!url) return text;
  return text
    .split('\n')
    .filter((line) => {
      const i = line.indexOf(url);
      if (i < 0 || line.slice(i + url.length).trim()) return true;
      const label = line.slice(0, i).trim();
      return !(label === '' || /^[^:]{1,40}:$/.test(label));
    })
    .join('\n')
    .trim();
}
