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

/** Русское склонение: plural(3, 'участник', 'участника', 'участников') → «3 участника». */
export function plural(n: number, one: string, few: string, many: string) {
  const d = n % 10;
  const dd = n % 100;
  const w = d === 1 && dd !== 11 ? one : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many;
  return `${n} ${w}`;
}

export const membersLabel = (n: number) => plural(n, 'участник', 'участника', 'участников');

export const fmtDuration = (sec: number) => `${Math.floor(sec / 60)}:${pad(Math.floor(sec % 60))}`;

/** «сегодня в 14:00», «завтра в 9:30», «23 октября в 14:00» — время конференции. */
export function dayTime(s?: string | null) {
  const d = parseDate(s);
  if (!d) return '';
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const day = dayKey(d) === dayKey(now) ? 'сегодня' : dayKey(d) === dayKey(tomorrow) ? 'завтра' : dayLabel(d.toISOString()).toLowerCase();
  return `${day} в ${timeOf(s)}`;
}

/** «ДД.ММ ЧЧ:ММ» (год — текущий, а если дата уже прошла — следующий); null — не разобрали. */
export function parseWhen(s: string, now = new Date()): Date | null {
  const m = /^\s*(\d{1,2})\.(\d{1,2})\s+(\d{1,2}):(\d{2})\s*$/.exec(s);
  if (!m) return null;
  const [d, mo, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const at = new Date(now.getFullYear(), mo - 1, d, h, mi);
  if (at.getDate() !== d) return null; // 31.02
  if (at.getTime() < now.getTime() - 60_000) at.setFullYear(at.getFullYear() + 1);
  return at;
}

/** Длинный адрес — «сайт/…/конец»: ссылка на S3 в пять строк забивала пузырь. Открывается полный. */
export function shortUrl(u: string): string {
  if (u.length <= 48) return u;
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/?#]+)(.*)$/i.exec(u);
  if (!m) return u;
  const tail = m[2].replace(/[?#].*$/, '').split('/').filter(Boolean).pop() ?? '';
  const end = tail.length > 24 ? `${tail.slice(0, 10)}…${tail.slice(-10)}` : tail;
  return end ? `${m[1]}/…/${end}` : m[1];
}
