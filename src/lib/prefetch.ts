/**
 * Прогрев после запуска: пока человек смотрит список чатов, в фоне готовим то, куда он скорее
 * всего пойдёт, — чтобы экран открылся сразу, а не со скелетоном и «тихой» загрузкой.
 *
 * 1. Данные — в кэш (память, а где можно — и диск) под теми же ключами и в том же виде, что берут
 *    экраны (useCached): папки и чаты каждой папки, архив, стикеры, настройки уведомлений.
 *    Переписка верхних чатов списка — в снимок msg_<id> (как его пишет экран чата): чат открывается
 *    сразу со свежими сообщениями. chat-messages прочитанным ничего не отмечает.
 * 1а. Картинки — в кэш expo-image: аватары верхних чатов и фото из их последних сообщений.
 * 2. Вкладки — preloadTabs (зовёт экран «Чаты»): экраны вкладок монтируются в фоне, первое нажатие
 *    не ждёт их создания.
 *
 * Запросы — по одному, после паузы и когда JS-поток свободен: старт и список чатов важнее.
 */
import { fetchFolders } from '@/components/ChatActions';
import { Image } from 'expo-image';
import { absUrl, api } from './api';
import { cacheScope, getCached, readCached, setCached } from './cache';
import { fetchStickers } from './compose';
import { getChatList, getViewingChat } from './chats';
import { warmLk } from './lk';
import type { Call, ChatInfo, ChatItem, Message } from './types';

// --- загрузчики экранов: одни и те же для экрана и прогрева (иначе в кэше окажется не тот вид) ---
const CALLS = '/messenger/api/calls';
export const CALLS_PAGE = 30;
export type CallsPage = { calls: Call[]; has_more: boolean };
export const fetchCallHistory = (offset: number) => api<CallsPage>(`${CALLS}/history/`, { query: { limit: CALLS_PAGE, offset } });
export const fetchConferences = () => api<{ conferences: Call[] }>(`${CALLS}/conferences/`).then((r) => r.conferences);
// ponytail: архив — одним запросом (limit=0 — все чаты); станет большим — страницы, как в общем списке
export const fetchArchive = () =>
  api<{ chats: ChatItem[] }>('/messenger/api/user-chats/', { query: { archived: 'only', limit: 0, nocache: 1, sort: 'unread', system: 'exclude' } }).then((r) => r.chats);
export type NotifChannels = { mobile: boolean; web_push: boolean; telegram: boolean; bitrix: boolean };
export const fetchNotifSettings = () => api<{ settings: NotifChannels }>('/messenger/api/notification-settings/').then((r) => r.settings);
export const fetchFolderChats = (id: number) => api<{ chats: ChatItem[] }>(`/messenger/api/folders/${id}/chats/`).then((r) => r.chats);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// RN: requestIdleCallback есть; в старых средах — просто пауза
const idle = () => new Promise<void>((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 50)));

/** Ключ в память: с диска, если там есть, и свежий — из сети. Ошибку глотаем: экран повторит сам. */
async function warm<T>(key: string, fetcher: () => Promise<T>, disk: boolean, scope: string) {
  await wait(STEP_GAP);
  if (disk && getCached(key) === undefined) await readCached(key);
  await idle();
  if (cacheScope() !== scope) return; // пока ждали, вышли или сменили сервер
  try {
    const data = await fetcher();
    if (cacheScope() === scope) setCached(key, data, disk);
  } catch {}
}

// --- переписка верхних чатов: снимок msg_<id> того же вида, что пишет ChatView ---
type ChatCache = { chat: ChatInfo; messages: Message[]; hasMore: boolean };
const TOP_CHATS = 8; // сверху списка: закреплённые и с непрочитанными — их откроют первыми
const AVATARS = 30;
const MSG_PAGE = 40; // как PAGE экрана чата
const MSG_KEEP = 300; // как MSG_CACHE_LIMIT

/** Шапка чата из строки списка — пока экран не загрузит полную (участники, закреп и т. п.). */
const infoFrom = (c: ChatItem): ChatInfo => ({
  id: c.id,
  is_group: c.is_group,
  is_pinned: c.is_pinned,
  is_muted: c.is_muted,
  title: c.title,
  avatar_letter: c.avatar_letter,
  avatar_url: c.avatar_url,
  avatar_thumb_url: c.avatar_thumb_url,
  other_user: c.other_user,
});

async function warmChat(c: ChatItem, scope: string) {
  const key = `msg_${c.id}`;
  if (getCached(key) === undefined) await readCached(key);
  await idle();
  if (cacheScope() !== scope || getViewingChat() === c.id) return; // открытый чат пишет снимок сам
  try {
    const r = await api<{ messages: Message[]; has_more: boolean }>(`/messenger/api/chat-messages/${c.id}/`, { query: { per_page: MSG_PAGE } });
    if (cacheScope() !== scope || getViewingChat() === c.id) return;
    const prev = getCached<ChatCache>(key);
    const known = new Set(prev?.messages.map((m) => m.id));
    // стыкуется с прошлым снимком — сливаем (история офлайн остаётся), нет — берём свежую страницу
    const joins = !!prev && r.messages.some((m) => known.has(m.id));
    const byId = new Map<number, Message>(joins ? prev!.messages.map((m) => [m.id, m]) : []);
    r.messages.forEach((m) => byId.set(m.id, m));
    const messages = [...byId.values()].sort((a, b) => a.id - b.id).slice(-MSG_KEEP);
    setCached(key, { chat: prev?.chat ?? infoFrom(c), messages, hasMore: joins ? prev!.hasMore || byId.size > MSG_KEEP : r.has_more } satisfies ChatCache);
    // фото последних сообщений — в кэш картинок: пузыри встанут сразу, без серых заглушек
    const photos = r.messages
      .slice(-10)
      .filter((m) => m.attachment?.type === 'image' || m.attachment?.type === 'video')
      .map((m) => absUrl(m.attachment!.preview_url || m.attachment!.thumb_url))
      .filter(Boolean);
    if (photos.length) Image.prefetch(photos, 'disk').catch(() => {});
  } catch {}
}

let warmedFor = '';

// Подготовка — малыми кусками и по очереди: Sentry показал до 0,4 с «замираний» сразу после запуска,
// когда вкладки и данные готовились почти одновременно. Сначала вкладки (preloadTabs, по одной в
// TAB_GAP), данные — после них, с паузой STEP_GAP между запросами.
const TAB_START = 2000;
const TAB_GAP = 1200;
const STEP_GAP = 300;

/** Один раз на сессию (пользователь + сервер). Зовёт корень приложения, когда сессия известна. */
export async function warmUp() {
  const scope = cacheScope();
  if (!scope || warmedFor === scope) return;
  warmedFor = scope;
  await wait(TAB_START + 3 * TAB_GAP + 500); // после вкладок: список чатов, сокет, затем экраны

  // контакты и звонки грузят сами вкладки при предзагрузке (preloadTabs) — второй раз не просим
  // аватары списка — сразу: их видно с первого кадра прокрутки
  const top = getChatList();
  const avatars = top
    .slice(0, AVATARS)
    .map((c) => absUrl(c.is_group ? c.avatar_thumb_url : c.other_user?.avatar_thumb_url))
    .filter(Boolean);
  if (avatars.length) Image.prefetch(avatars, 'memory-disk').catch(() => {});
  for (const c of top.slice(0, TOP_CHATS)) {
    await warmChat(c, scope);
    await wait(STEP_GAP);
  }

  await warm('folders', fetchFolders, true, scope);
  // переключение папок — без ожидания: чаты каждой папки заранее
  for (const f of getCached<{ id: number }[]>('folders') ?? []) await warm(`folder_${f.id}`, () => fetchFolderChats(f.id), true, scope);
  await warm('stickers', fetchStickers, true, scope);
  await warm('archive', fetchArchive, true, scope);
  await warm('notif', fetchNotifSettings, false, scope);
  // библиотека звонков — последней: старту она мешала, а первому звонку пригодится готовой
  await idle();
  warmLk();
}

/**
 * Вкладки — заранее, в фоне (navigator.preload): первое нажатие «Контакты» / «Настройки» / «Звонки»
 * не ждёт создания экрана. Зовёт экран «Чаты» своей навигацией — она и есть навигатор вкладок,
 * поэтому preload не трогает стек (открыли приложение сразу в чат из пуша — всё равно безопасно).
 */
export async function preloadTabs(nav: { preload: (name: 'contacts' | 'settings' | 'calls') => void }) {
  await wait(TAB_START);
  // по одной: каждая вкладка — заметный кусок работы JS; лёгкие — первыми
  for (const name of ['settings', 'calls', 'contacts'] as const) {
    await idle();
    try {
      nav.preload(name);
    } catch {}
    await wait(TAB_GAP);
  }
}
