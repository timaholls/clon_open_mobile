import { api } from './api';
import { useCached } from './cache';
import type { Target } from './messages';
import { newNonce } from './outbox';
import type { Message } from './types';

// Стикеры, GIF и альбомы — контракт сервера в docs/API.md (send-message: sticker_id / gif_id / album_id).

export type Sticker = { id: number; url: string; emoji: string; width: number; height: number };
export type StickerPack = { id: number; title: string; stickers: Sticker[] };
export type Gif = { id: string; preview_url: string; width: number; height: number };
/** enabled: false — на сервере нет ключа Tenor, вкладку GIF не показываем */
export type GifPage = { enabled: boolean; results: Gif[]; next: string | null };

const PATH = '/messenger/api/send-message/';
const addr = (t: Target) => (t.isGroup ? { chat_id: t.chatId } : { receiver_id: t.receiverId });

export const fetchStickers = () => api<{ packs: StickerPack[] }>('/messenger/api/stickers/').then((r) => r.packs);

/** Наборы меняются в админке редко — на диске, чтобы панель открывалась сразу и после перезапуска. */
export const useStickers = () => useCached('stickers', fetchStickers, true);

/** Пустой q — популярные. pos — next прошлой страницы. */
export const searchGifs = (q: string, pos?: string | null) => api<GifPage>('/messenger/api/gifs/', { query: { q, pos } });

type Extra = { replyTo?: number | null; nonce?: string };

// Файл сервер берёт свой (стикер — тот же объект хранилища, GIF качает с Tenor), поэтому обычный JSON.
const sendJson = (t: Target, body: Record<string, unknown>, o: Extra) =>
  api<{ message: Message }>(PATH, {
    json: { ...addr(t), content: '', reply_to_message_id: o.replyTo || null, client_nonce: o.nonce, ...body },
  }).then((r) => r.message);

export const sendSticker = (t: Target, stickerId: number, o: Extra = {}) => sendJson(t, { sticker_id: stickerId }, o);
export const sendGif = (t: Target, gifId: string, o: Extra = {}) => sendJson(t, { gif_id: gifId }, o);

/** Формат album_id сервера — [A-Za-z0-9_-]{8,32}; newNonce даёт 9–18 таких символов. */
export const newAlbumId = newNonce;

// ---------- для ленты (MessageBubble / ChatView) ----------

const albumItem = (m: Message) =>
  !!m.album_id && !m.is_revoked && !m.is_sticker && (m.attachment?.type === 'image' || m.attachment?.type === 'video');

/**
 * Сколько сообщений с i-го — один альбом: подряд идущие фото/видео одного автора с одним album_id,
 * не больше 10. Не альбом — 1. Альбом из одного сообщения рисуется обычным пузырём.
 */
export function albumRun(list: Message[], i: number): number {
  const m = list[i];
  if (!albumItem(m)) return 1;
  let n = 1;
  while (n < 10 && i + n < list.length && albumItem(list[i + n]) && list[i + n].album_id === m.album_id && list[i + n].sender_id === m.sender_id) n++;
  return n;
}

const EMOJI_CLUSTER =
  /\p{Regional_Indicator}{2}|[0-9#*]️?⃣|\p{Extended_Pictographic}[️\p{Emoji_Modifier}]?(?:‍\p{Extended_Pictographic}[️\p{Emoji_Modifier}]?)*/gu;

/** Сообщение только из 1–3 эмодзи (как в Telegram — крупно и без пузыря): их число, иначе 0. */
export function emojiOnly(text: string): number {
  const t = text.replace(/\s+/g, '');
  if (!t || t.length > 40) return 0;
  const m = t.match(EMOJI_CLUSTER);
  return m && m.length <= 3 && m.join('') === t ? m.length : 0;
}

/**
 * Сетка альбома как в Telegram: ряды по 3 (первые — по 2, чтобы не оставался один), у трёх — 1 + 2.
 * Ряд заполняет ширину, высота подбирается по пропорциям фото (cover срезает только крайности).
 * ratios — width/height каждого (неизвестно — 1).
 */
export function albumLayout(ratios: number[], maxW: number, gap = 2): { w: number; h: number }[][] {
  const n = ratios.length;
  const sizes = n <= 2 ? [n] : n === 3 ? [1, 2] : n % 3 === 1 ? [2, 2] : n % 3 === 2 ? [2] : [];
  while (sizes.reduce((a, b) => a + b, 0) < n) sizes.push(3);
  let i = 0;
  return sizes.map((k) => {
    const rs = ratios.slice(i, (i += k)).map((r) => Math.min(Math.max(r || 1, 0.5), 2));
    const sum = rs.reduce((a, b) => a + b, 0);
    const free = maxW - gap * (k - 1);
    const h = Math.round(Math.min(Math.max(free / sum, 80), maxW * 0.75));
    const ws = rs.map((r) => Math.floor((free * r) / sum));
    ws[k - 1] += free - ws.reduce((a, b) => a + b, 0); // остаток округления — последнему
    return ws.map((w) => ({ w, h }));
  });
}
