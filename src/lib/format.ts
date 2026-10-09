import type { Attachment, Message } from './types';

const LABELS: Record<string, string> = {
  image: 'Фото',
  video: 'Видео',
  audio: 'Голосовое',
  document: 'Документ',
  other: 'Вложение',
  link: 'Ссылка',
  checklist: 'Чек-лист',
};

export const attachmentLabel = (a?: Attachment | null) => (a ? LABELS[a.type] || 'Вложение' : '');

/** Тот же текст превью, что сервер кладёт в last_message (message_format.py). */
export function previewOf(m: Pick<Message, 'content' | 'attachment' | 'is_revoked'>) {
  if (m.is_revoked) return 'Сообщение удалено';
  const text = (m.content || '').trim();
  return text ? text.slice(0, 50) : attachmentLabel(m.attachment) || 'Сообщение';
}

const pad = (n: number) => String(n).padStart(2, '0');
export const parseDate = (s?: string | null) => (s ? new Date(s) : null);
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export const timeOf = (s?: string | null) => {
  const d = parseDate(s);
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
};

/** Время в списке чатов: сегодня — часы, вчера — «Вчера», раньше — дата. */
export function shortWhen(s?: string | null) {
  const d = parseDate(s);
  if (!d) return '';
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return timeOf(s);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return 'Вчера';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}${d.getFullYear() === now.getFullYear() ? '' : `.${String(d.getFullYear()).slice(2)}`}`;
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** Разделитель дня в ленте. */
export function dayLabel(s: string) {
  const d = new Date(s);
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return 'Сегодня';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return 'Вчера';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}

export const sameDay = (a: string, b: string) => dayKey(new Date(a)) === dayKey(new Date(b));

/** «В сети» / «был(а) 12 мин. назад» из status/last_seen сервера. */
export function presence(u?: { status?: string; last_seen?: string | null; is_self?: boolean } | null) {
  if (!u || u.is_self) return '';
  if (u.status === 'Online') return 'в сети';
  if (!u.last_seen) return 'не в сети';
  return /назад|^\d/.test(u.last_seen) ? `был(а) ${u.last_seen}` : u.last_seen.toLowerCase();
}

export const fmtDuration = (sec: number) => `${Math.floor(sec / 60)}:${pad(Math.floor(sec % 60))}`;
