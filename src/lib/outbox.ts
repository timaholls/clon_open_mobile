import { Alert, AppState } from 'react-native';
import { ApiError } from './api';
import { readCached, setCached } from './cache';
import { sendMessage, type Target } from './messages';
import type { Message } from './types';
import { socket } from './ws';

// Очередь отправки текста. Нет сети — сообщение не пропадает с ошибкой, а ждёт и уходит само:
// при переподключении сокета, возврате в приложение и раз в 15 с. Лежит на диске (кэш по
// пользователю) — переживает и перезапуск. Отказ сервера (4xx/5xx) — не повторяем, сообщаем,
// а текст возвращаем в черновик чата.
// Повтор безопасен: у сообщения один client_nonce на все попытки — ответ на первую мог потеряться
// уже после записи (таймаут, обрыв), и сервер по nonce не сохранит его второй раз.

export type OutItem = { chatId: number; target: Target; content: string; replyTo: number | null; pending: Message; nonce: string };
export type OutEvent = { type: 'sent'; chatId: number; tempId: number; message: Message } | { type: 'failed'; chatId: number; tempId: number; error: string };

let items: OutItem[] = [];
let running: Promise<void> | null = null;
const subs = new Set<(e: OutEvent) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

const save = () => setCached('outbox', items);
const emit = (e: OutEvent) => subs.forEach((f) => f(e));

/** Формат client_nonce сервера: 8–64 символа [A-Za-z0-9_-]; уникален в пределах пользователя. */
export const newNonce = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

export const outboxFor = (chatId: number) => items.filter((i) => i.chatId === chatId).map((i) => i.pending);

export function subscribeOutbox(fn: (e: OutEvent) => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function enqueue(item: Omit<OutItem, 'nonce'>) {
  items = [...items, { ...item, nonce: newNonce() }];
  save();
  arm();
  // не отправляем мимо очереди: старое, ждущее сети, ушло бы позже нового
  flushOutbox();
}

/** true — с сообщением решено (ушло, отказано или его уже забрало эхо сокета); false — нет сети. */
async function attempt(item: OutItem): Promise<boolean> {
  const id = item.pending.id;
  try {
    const message = await sendMessage(item.target, { content: item.content, replyTo: item.replyTo, nonce: item.nonce });
    dropOutbox(id);
    emit({ type: 'sent', chatId: item.chatId, tempId: id, message });
  } catch (e: any) {
    // пока ждали ответа, эхо сокета показало, что сообщение сохранено, — ни повтора, ни ошибки
    if (!items.includes(item)) return true;
    // нет связи (status 0: таймаут, обрыв) или техработы (503) — ждём; иначе сервер отказал — повтор не поможет
    if (e instanceof ApiError && (e.status === 0 || e.status === 503)) return false;
    dropOutbox(id);
    await restoreDraft(item);
    emit({ type: 'failed', chatId: item.chatId, tempId: id, error: e?.message || 'Не отправлено' });
    // здесь, а не в экране чата: из чата могли уйти, и сообщение пропало бы молча
    Alert.alert('Не отправлено', `${e?.message || 'Сервер отказал'}\n\nТекст сообщения вернули в черновик чата.`);
  }
  return true;
}

/** Текст отклонённого — в конец черновика чата (тот же ключ draft_<id>, что у поля ввода). */
async function restoreDraft(item: OutItem) {
  const key = `draft_${item.chatId}`;
  const cur = await readCached<string>(key);
  setCached(key, cur?.trim() ? `${cur}\n${item.content}` : item.content);
}

/** Убрать из очереди. Снаружи — когда эхо сокета уже принесло это сообщение: повтор не нужен. */
export function dropOutbox(id: number) {
  if (!items.some((i) => i.pending.id === id)) return;
  items = items.filter((i) => i.pending.id !== id);
  save();
  if (!items.length && timer) {
    clearInterval(timer);
    timer = null;
  }
}

/**
 * Отправить ожидающие — по одному и по порядку. Проход один на всех (таймер, сокет, возврат
 * в приложение, новое сообщение): параллельные проходы пускали бы более новые вперёд. Первое,
 * что упёрлось в сеть, останавливает очередь — всё, что за ним, ждёт его.
 */
export function flushOutbox() {
  return (running ??= (async () => {
    for (;;) {
      const next = items[0];
      if (!next || !(await attempt(next))) break;
    }
  })().finally(() => {
    running = null;
  }));
}

function arm() {
  if (!timer && items.length) timer = setInterval(flushOutbox, 15_000);
}

/** После входа: поднять неотправленное с диска (скоуп кэша уже стоит на пользователе). */
export async function loadOutbox() {
  const saved = await readCached<OutItem[]>('outbox');
  if (saved?.length) {
    const known = new Set(items.map((i) => i.pending.id));
    // с диска — старше поставленного в этом запуске: вперёд очереди
    items = [...saved.filter((i) => !known.has(i.pending.id)), ...items];
    arm();
    flushOutbox();
  }
}

export function resetOutbox() {
  items = [];
  if (timer) clearInterval(timer);
  timer = null;
}

socket.subscribe((e) => {
  if (e.type === '_status' && e.online && items.length) flushOutbox();
});
AppState.addEventListener('change', (s) => {
  if (s === 'active' && items.length) flushOutbox();
});
