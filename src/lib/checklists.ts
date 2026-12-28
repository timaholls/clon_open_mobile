import { api } from './api';

// Чек-листы групп — контракт в docs/API.md. Карточка приходит в сообщении (checklist) и целиком — ответом на
// каждое действие; права (can_toggle, can_manage) сервер считает для того, кто спросил.

export type ChecklistItem = {
  id: number;
  task: string;
  description: string;
  /** ГГГГ-ММ-ДД */
  due_date: string | null;
  is_done: boolean;
  done_by_name: string | null;
  assignee_id: number | null;
  assignee_name: string | null;
  can_toggle: boolean;
};
export type Checklist = {
  id: number;
  title: string;
  chat_id: number;
  assignee_id: number | null;
  assignee_name: string | null;
  progress_percent: number;
  done_count: number;
  total_count: number;
  items: ChecklistItem[];
  can_manage: boolean;
};
/** id — у пункта, который уже был. */
export type DraftItem = { id?: number; task: string; description: string; due_date: string | null; assignee_id: number | null };
export type ChecklistDraft = { title: string; assignee_id: number | null; items: DraftItem[] };

const BASE = '/messenger/api/checklist';
const card = (r: { checklist: Checklist }) => r.checklist;

export const fetchChecklist = (id: number) => api<{ checklist: Checklist }>(`${BASE}/${id}/`).then(card);
export const toggleItem = (id: number, itemId: number, done: boolean) =>
  api<{ checklist: Checklist }>(`${BASE}/${id}/item/${itemId}/toggle/`, { json: { done } }).then(card);
export const createChecklist = (chatId: number, d: ChecklistDraft) =>
  api<{ checklist: Checklist }>(`/messenger/api/group/${chatId}/checklists/create/`, { json: d }).then(card);
/** Без items сервер пункты не трогает; с ними — создаёт заново, и отметки пропадают. */
export const updateChecklist = (id: number, d: Omit<ChecklistDraft, 'items'> & { items?: DraftItem[] }) => api<{ checklist: Checklist }>(`${BASE}/${id}/update/`, { json: d }).then(card);
export const deleteChecklist = (id: number) => api(`${BASE}/${id}/delete/`, { json: {} });

/** Менялись ли сами пункты (состав, порядок, содержание), а не только название и ответственный. */
export const itemsChanged = (was: ChecklistItem[], now: DraftItem[]) =>
  was.length !== now.length ||
  was.some((w, i) => {
    const n = now[i];
    return n.id !== w.id || n.task !== w.task.trim() || n.description !== (w.description ?? '').trim() || n.due_date !== w.due_date || n.assignee_id !== w.assignee_id;
  });

/** «ДД.ММ» или «ДД.ММ.ГГГГ» → ГГГГ-ММ-ДД. Год не указан — ближайшая такая дата. Не дата — null. */
export function parseDue(s: string, now = new Date()): string | null {
  const m = /^\s*(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{4}))?\s*$/.exec(s);
  if (!m) return null;
  const [d, mo] = [Number(m[1]), Number(m[2])];
  const at = (y: number) => new Date(y, mo - 1, d);
  let y = m[3] ? Number(m[3]) : now.getFullYear();
  if (!m[3] && at(y) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) y++;
  const r = at(y);
  if (r.getMonth() !== mo - 1 || r.getDate() !== d) return null; // 31.02
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** ГГГГ-ММ-ДД → «ДД.ММ.ГГГГ». */
export const dueLabel = (iso?: string | null) => (iso ? iso.split('-').reverse().join('.') : '');
/** Срок прошёл (сам день — ещё нет). */
export const isLate = (iso: string | null, now = new Date()) => {
  if (!iso) return false;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d + 1) <= now;
};
