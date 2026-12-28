import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { MSG_CACHE_LIMIT, getCached, readCached, setCached } from './cache';
import { previewOf } from './format';
import { lineMessage, loadLines, resetLines } from './lines';
import { loadNotices, refreshNoticesSoon, resetNotices } from './notices';
import type { ChatItem, Message } from './types';
import { socket } from './ws';

// Список чатов — общий для экранов стор: его правят и экран списка, и события сокета.

// loaded — список хотя бы раз пришёл с сервера (до этого — скелетон, а не «Чатов пока нет»).
// total — сколько чатов всего на сервере (загружены могут быть не все страницы); null — ещё не знаем.
// Архивные в списке не лежат (archived=exclude): только счётчики для строки «Архив» —
// archivedUnread — сколько архивных ЧАТОВ с непрочитанными, а не сообщений.
type State = {
  chats: ChatItem[];
  total: number | null;
  loading: boolean;
  hasMore: boolean;
  error: string | null;
  loaded: boolean;
  archivedCount: number;
  archivedUnread: number;
};
const EMPTY: State = { chats: [], total: null, loading: false, hasMore: false, error: null, loaded: false, archivedCount: 0, archivedUnread: 0 };
let state: State = EMPTY;
const subs = new Set<() => void>();
/** disk = false — «печатает…» и «в сети»: приходят часто, а на диске всё равно устарели бы. */
const set = (patch: Partial<State>, disk = true) => {
  state = { ...state, ...patch };
  // на диск — только серверный список (с правками сокета), не поднятый с диска и не сброшенный
  // «печатает…» — живое состояние, на диск не пишем (иначе после перезапуска висело бы)
  // 100, а не страница: у недавних чатов есть снимок переписки (msg_<id>) — их можно открыть без сети
  if (disk && patch.chats && state.loaded) setCached('chats', state.chats.slice(0, 100).map(({ typing, ...c }) => c));
  subs.forEach((f) => f());
};

let myId = 0;
let viewing: number | null = null;
export const setChatsViewing = (id: number | null) => (viewing = id);
/** Сбросить, только если смотрим всё ещё этот чат: чат Б, открытый поверх А, иначе терял бы
 *  отметку «смотрю» при уходе с А — и в Б снова росли непрочитанные. */
export const clearChatsViewing = (id: number) => {
  if (viewing === id) viewing = null;
};

const PAGE = 40;

let reloadQueued = false;
const typingTimers = new Map<number, ReturnType<typeof setTimeout>>();
// поколение: выход или смена сервера отменяют ответ, который ещё в пути
let gen = 0;

export async function loadChats(more = false) {
  if (state.loading) {
    // обновление во время загрузки не теряем — повторим после неё (догрузку можно и пропустить)
    if (!more) reloadQueued = true;
    return;
  }
  const g = gen;
  set({ loading: true, error: null });
  try {
    const offset = more ? state.chats.length : 0;
    // обновление берёт столько, сколько уже долистали, — иначе список обрезался бы до первой страницы
    const limit = more ? PAGE : Math.min(Math.max(PAGE, state.chats.length), 200);
    // nocache: кэш списка не сбрасывается на «прочитано» — иначе висят старые счётчики
    const r = await api<{ chats: ChatItem[]; has_more: boolean; total?: number; archived_count?: number; archived_unread?: number }>(
      '/messenger/api/user-chats/',
      // system=exclude — без служебных чатов (они под колокольчиком) и обращений в подразделение;
      // порядок — на сервере: иначе страницы «поехали» бы относительно клиентской сортировки
      { query: { limit, offset, nocache: 1, archived: 'exclude', sort: 'unread', system: 'exclude' } },
    );
    if (g !== gen) return;
    // открытый чат прочитан: ответ мог собраться до того, как сервер записал mark_read, — иначе
    // вернувшийся счётчик висел бы в списке и в бейдже приложения
    const fresh = r.chats.map((c) => (c.id === viewing && c.unread_count ? { ...c, unread_count: 0 } : c));
    // неизменившиеся чаты — те же объекты: memo-строки списка не перерисовываются
    const prevById = new Map(state.chats.map((c) => [c.id, c]));
    const keep = (c: ChatItem) => {
      const o = prevById.get(c.id);
      return o && JSON.stringify(o) === JSON.stringify(c) ? o : c;
    };
    const merged = more ? dedupe([...state.chats, ...fresh]) : fresh.map(keep);
    // сервер про «прочитанные на месте» не знает — пока такие есть, раскладываем сами
    const chats = sticky.size ? sortChats(merged) : merged;
    const total = r.total ?? null;
    const rest = { chats, total, hasMore: r.has_more, loading: false, archivedCount: r.archived_count ?? 0, archivedUnread: r.archived_unread ?? 0 };
    set(more ? rest : { ...rest, loaded: true });
  } catch (e: any) {
    if (g !== gen) return;
    set({ loading: false, error: e.message });
  }
  if (reloadQueued) {
    reloadQueued = false;
    loadChats();
  }
}

const dedupe = (list: ChatItem[]) => {
  const seen = new Set<number>();
  return list.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
};

// Прочитанные за этот заход чаты держим на месте (в группе непрочитанных), как Telegram: открыл чат —
// вернулся, а он уже уехал вниз, и строки под пальцем перескочили. Место отпускаем, когда приложение
// уходит в фон, список обновляют жестом или в чат пришло новое сообщение.
const sticky = new Set<number>();
const looksUnread = (c: ChatItem) => !!c.unread_count || sticky.has(c.id);

/** Отпустить «прочитанные на месте» и разложить список заново. */
export function releaseSticky() {
  if (!sticky.size) return;
  sticky.clear();
  set({ chats: sortChats(state.chats) });
}
// в фоне список не видно — там и пересортировываем, а не на глазах при возврате
AppState.addEventListener('change', (s) => {
  if (s === 'background') releaseSticky();
});

/** Порядок один (выбора нет): закреплённые, затем с непрочитанными, внутри — по последней
 *  активности. Как на сервере с sort=unread (_chat_list_sort_key) — иначе страницы «поедут». */
export const sortChats = (list: ChatItem[]) =>
  [...list].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    if (looksUnread(a) !== looksUnread(b)) return looksUnread(a) ? -1 : 1;
    return (b.last_activity || '').localeCompare(a.last_activity || '');
  });

// поля, от которых зависит порядок списка (sortChats); «печатает…», «без звука» и прочее его не меняют
const ORDER_KEYS: (keyof ChatItem)[] = ['is_pinned', 'unread_count', 'last_activity'];

export function patchChat(id: number, patch: Partial<ChatItem>) {
  const cur = state.chats.find((c) => c.id === id);
  const keys = Object.keys(patch) as (keyof ChatItem)[];
  if (!cur || keys.every((k) => cur[k] === patch[k])) return;
  if (patch.unread_count === 0 && cur.unread_count > 0) sticky.add(id); // прочитали — пока на месте
  const chats = state.chats.map((c) => (c.id === id ? { ...c, ...patch } : c));
  // «печатает…» приходит часто — без пересортировки всего списка на каждое событие
  set({ chats: keys.some((k) => ORDER_KEYS.includes(k)) ? sortChats(chats) : chats }, keys.some((k) => k !== 'typing'));
}

export function removeChat(id: number) {
  if (!state.chats.some((c) => c.id === id)) return;
  set({ chats: state.chats.filter((c) => c.id !== id), total: state.total && state.total - 1 });
}

// Последний учтённый id сообщения по чату — чтобы new_message и message_notification (сервер шлёт
// оба: комнатой и личным каналом, тот и другой и отправителю) и повтор после resync не задваивали
// непрочитанные.
const lastSeenId = new Map<number, number>();

let reloadTimer: ReturnType<typeof setTimeout> | null = null;

export function applyMessage(m: Message, muted = false) {
  sticky.delete(Number(m.chat_id)); // новое сообщение — чат встаёт туда, где ему место
  const chatId = Number(m.chat_id);
  if (!chatId) return;
  // не чаты списка: служебные — под колокольчик, обращения в моё подразделение — в свой блок
  if (m.is_notice) return refreshNoticesSoon();
  if (lineMessage(chatId, m.line_client_id, myId)) return;
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) {
    // Тихое уведомление о чате, которого нет в списке, — это архивный чат без звука (из архива он
    // не выходит) или хвост альбома, чей первый снимок список уже перезагрузил: перезапрос не нужен,
    // а у шумной архивной группы он шёл бы на каждое сообщение.
    // Своё с другого устройства тоже приходит тихим — новый чат с ним в список подтянуть надо.
    if (muted && m.sender_id !== myId) return;
    // чат был скрыт, лежал в архиве (входящее достаёт его, если у чата есть звук), ещё не
    // долистан или это первое сообщение от нового собеседника — сервер его уже вернул.
    // Пачка сообщений — один перезапрос.
    if (!reloadTimer)
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        loadChats();
      }, 800);
    return;
  }
  if (m.id <= (lastSeenId.get(chatId) ?? 0)) return;
  lastSeenId.set(chatId, m.id);
  const own = m.sender_id === myId;
  // Переписка чата в памяти (снимок экрана чата, msg_<id>) — сразу с новым сообщением: открытый
  // потом чат покажет его мгновенно, а не сначала старое, а через секунду новое из сети.
  // Только если снимок кончается раньше (без перестановок) и у события есть дата (у части
  // message_notification её нет).
  if (viewing !== chatId && m.created_at) {
    const key = `msg_${chatId}`;
    const snap = getCached<{ messages: Message[] }>(key);
    const last = snap?.messages[snap.messages.length - 1];
    if (snap && last && m.id > last.id) {
      // как normalize в ChatView: is_own/is_read событий посчитаны для отправителя
      const n = own === m.is_own ? m : { ...m, is_own: own, is_read: own ? m.is_read : true };
      setCached(key, { ...snap, messages: [...snap.messages, n].slice(-MSG_CACHE_LIMIT) }, 'deferred');
    }
  }
  // message_notification, отправленное через сокет с сайта, приходит без created_at
  const at = m.created_at || new Date().toISOString();
  patchChat(chatId, {
    last_message: {
      content: previewOf(m),
      created_at: at,
      is_own: own,
      has_attachment: !!m.has_attachment,
      attachment: m.attachment ?? null,
      own_is_read: own ? false : undefined,
    },
    last_activity: at,
    unread_count: own || viewing === chatId ? chat.unread_count : chat.unread_count + 1,
  });
}

export function initChatsSync(userId: number) {
  myId = userId;
  return socket.subscribe((e) => {
    switch (e.type) {
      case 'new_message':
      case 'message_notification':
        applyMessage(e.message, e.type === 'message_notification' && !!e.muted);
        break;
      case 'message_read':
        if (e.user_id === myId) patchChat(e.chat_id, { unread_count: 0 });
        else {
          const c = state.chats.find((x) => x.id === e.chat_id);
          // в группе сервер считает своё прочитанным, только когда прочли все, — одно событие
          // (прочёл один участник) дало бы две галочки, которые откатятся при обновлении списка
          if (c?.last_message?.is_own && !c.is_group) patchChat(e.chat_id, { last_message: { ...c.last_message, own_is_read: true } });
        }
        break;
      case 'new_chat_created':
      case 'group_member_added': // состав или название группы поменялись
      case 'group_member_removed':
      case 'group_info_updated':
        loadChats();
        break;
      case 'resync':
        loadChats();
        loadLines();
        loadNotices();
        break;
      case 'reaction_notification':
        // на моё сообщение отреагировали: чат поднимается с «Анна: ❤️ на «текст»», как на сайте
        patchChat(Number(e.chat_id), {
          last_message: { content: e.preview, created_at: e.created_at, is_own: false, has_attachment: false, attachment: null },
          last_activity: e.created_at,
        });
        break;
      case 'chat_typing': {
        // «печатает…» в списке, даже когда чат не открыт; гасим сами — событие «перестал» может не прийти
        const id = Number(e.chat_id);
        clearTimeout(typingTimers.get(id));
        if (e.typing) {
          patchChat(id, { typing: e.user_name || 'кто-то' });
          typingTimers.set(id, setTimeout(() => patchChat(id, { typing: undefined }), 6000));
        } else patchChat(id, { typing: undefined });
        break;
      }
      case 'presence':
        // «в сети» без перезагрузки: у личных чатов с этим человеком. Нет таких — список не трогаем:
        // событие приходит обо всех, и каждое перерисовывало бы экраны впустую
        if (!state.chats.some((c) => c.other_user?.id === e.user_id)) break;
        set(
          {
            chats: state.chats.map((c): ChatItem => {
              const u = c.other_user;
              if (!u || u.id !== e.user_id) return c;
              return { ...c, other_user: { ...u, status: e.online ? 'Online' : 'Offline', last_seen: e.online ? null : (e.last_seen ?? u.last_seen) } };
            }),
          },
          false,
        );
        break;
      case 'group_chat_destroyed':
        removeChat(e.chat_id);
        break;
    }
  });
}

export function resetChats() {
  gen++;
  reloadQueued = false;
  lastSeenId.clear();
  resetLines();
  resetNotices();
  set(EMPTY);
}

/** Первая страница с диска — до ответа сервера. loaded не ставит: такой список не пишется обратно. */
export async function hydrateChats() {
  const g = gen;
  const v = await readCached<ChatItem[]>('chats');
  if (g === gen && v && !state.loaded) set({ chats: v });
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
const HIDDEN_MS = 1000;
/** Подписка скрытого экрана: пачка событий — одна перерисовка, не чаще раза в секунду. */
export const subscribeHidden = (f: () => void) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    t ??= setTimeout(() => {
      t = undefined;
      f();
    }, HIDDEN_MS);
  };
  subs.add(later);
  return () => {
    clearTimeout(t);
    subs.delete(later);
  };
};
/**
 * hidden — экран под другим (чат открыт поверх списка) или на соседней вкладке: рисовать его на каждое
 * событие незачем, это отнимало кадры у открытого чата. Не замораживаем совсем: при свайпе «назад» список
 * виден ещё до возврата. Вернулись — свежее состояние сразу.
 */
export const useChats = (hidden = false) => useSyncExternalStore(hidden ? subscribeHidden : subscribe, () => state);
/** Перерисовка только когда меняется выбранное (примитив или тот же объект), а не на любое событие списка. */
export const useChatsSelector = <T>(sel: (s: State) => T) => useSyncExternalStore(subscribe, () => sel(state));
export const getChat = (id: number) => state.chats.find((c) => c.id === id);
/** Список как есть (уже в порядке экрана) и открытый сейчас чат — для фоновой подготовки (lib/prefetch). */
export const getChatList = () => state.chats;
export const getViewingChat = () => viewing;
