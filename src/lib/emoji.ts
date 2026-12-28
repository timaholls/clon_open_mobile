import { getCached, readCached, setCached } from './cache';
import { EMOJI_KEYS, EMOJI_TEXT } from './emojiData';

// эмодзи целиком: флаг, цифра в рамке, составной (люди, профессии), флаг Англии с метками
const EMOJI_CLUSTER =
  /\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?[\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*/gu;
const ANY = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u;

const known = new Set(EMOJI_KEYS.split(' '));

/** Ключ эмодзи: без U+FE0F («❤» и «❤️» — одно и то же). */
export const emojiKey = (e: string) => e.replace(/\uFE0F/g, '');

/** «™» и «→» без U+FE0F — обычные знаки текста, а не эмодзи. */
const isSign = (e: string) => e.length === 1 && EMOJI_TEXT.includes(e);
/** Есть ли эмодзи в нашем шрифте. */
export const inFont = (e: string) => known.has(emojiKey(e)) && !isSign(e);

/**
 * Каким текстом эмодзи рисуется нашим шрифтом. U+FE0F — после знаков, которые без него шрифт считает
 * буквами («🤷‍♂» приходит и так). Цифры в рамке — отдельные знаки: сами цифры в шрифт не положить,
 * он перехватил бы все цифры поля ввода.
 */
export function fontText(e: string) {
  const k = emojiKey(e);
  if (k.endsWith('\u20E3')) return String.fromCodePoint(0xf0000 + '0123456789#*'.indexOf(k[0]));
  return [...k].map((ch) => (EMOJI_TEXT.includes(ch) ? ch + '\uFE0F' : ch)).join('');
}

/**
 * Годится ли наш шрифт полю ввода с таким текстом. Отдельному эмодзи в поле свой шрифт не дать, а чего
 * в шрифте нет (оттенок кожи у составных), рассыпалось бы на части — тогда всё поле остаётся с системным.
 */
export function fieldInFont(text: string) {
  const list = (splitEmoji(text) ?? []).filter((p) => p.emoji && !isSign(p.text)).map((p) => p.text);
  const whole = (e: string) => [...e].every((ch, i, all) => !EMOJI_TEXT.includes(ch) || all[i + 1] === '\uFE0F');
  return list.length > 0 && list.every((e) => inFont(e) && !e.endsWith('\u20E3') && whole(e));
}

/** Эмодзи по порядку, если в тексте только они (не больше max), иначе пусто. */
export function onlyEmoji(text: string, max = 3): string[] {
  const t = text.replace(/\s+/g, '');
  if (!t || t.length > 40) return [];
  const m = t.match(EMOJI_CLUSTER);
  return m && m.length <= max && m.join('') === t && !m.some(isSign) ? m : [];
}

/** Текст, разрезанный на куски: обычный текст и эмодзи по одному. Без эмодзи — null (частый случай). */
export function splitEmoji(text: string): { text: string; emoji: boolean }[] | null {
  if (!ANY.test(text)) return null;
  const out: { text: string; emoji: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(EMOJI_CLUSTER)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), emoji: false });
    out.push({ text: m[0], emoji: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), emoji: false });
  return out;
}

// --- недавние (панель эмодзи): на устройстве, у каждого входа свои ---
const RECENT = 'emoji_recent';
const RECENT_MAX = 24;
export const recentEmoji = () => getCached<string[]>(RECENT) ?? [];
export const loadRecentEmoji = () => readCached<string[]>(RECENT);
export const rememberEmoji = (e: string) => setCached(RECENT, [e, ...recentEmoji().filter((x) => emojiKey(x) !== emojiKey(e))].slice(0, RECENT_MAX));
