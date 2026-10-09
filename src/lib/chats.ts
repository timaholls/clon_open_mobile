import { useSyncExternalStore } from 'react';
import { api } from './api';
import { previewOf } from './format';
import type { ChatItem, Message } from './types';
import { socket } from './ws';

// Список чатов — общий для экранов стор: его правят и экран списка, и события сокета.

type State = { chats: ChatItem[]; loading: boolean; hasMore: boolean; error: string | null };
let state: State = { chats: [], loading: false, hasMore: false, error: null };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};

let myId = 0;
let viewing: number | null = null;
export const setChatsViewing = (id: number | null) => (viewing = id);

const PAGE = 40;

let reloadQueued = false;

export async function loadChats(more = false) {
  if (state.loading) {
    // обновление во время загрузки не теряем — повторим после неё (догрузку можно и пропустить)
    if (!more) reloadQueued = true;
    return;
  }
  set({ loading: true, error: null });
  try {
    const offset = more ? state.chats.length : 0;
    // nocache: кэш списка не сбрасывается на «прочитано» — иначе висят старые счётчики
    const r = await api<{ chats: ChatItem[]; has_more: boolean }>('/messenger/api/user-chats/', {
      query: { limit: PAGE, offset, nocache: 1 },
    });
    const chats = more ? dedupe([...state.chats, ...r.chats]) : r.chats;
    set({ chats, hasMore: r.has_more, loading: false });
  } catch (e: any) {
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

/** закреплённые первыми, затем по последней активности — как на сервере */
const sort = (list: ChatItem[]) =>
  [...list].sort((a, b) =>
    a.is_pinned !== b.is_pinned ? (a.is_pinned ? -1 : 1) : (b.last_activity || '').localeCompare(a.last_activity || ''),
  );

export function patchChat(id: number, patch: Partial<ChatItem>) {
  set({ chats: sort(state.chats.map((c) => (c.id === id ? { ...c, ...patch } : c))) });
}

export function removeChat(id: number) {
  set({ chats: state.chats.filter((c) => c.id !== id) });
}

// Последний учтённый id сообщения по чату — чтобы new_message и message_notification
// (и повтор после resync) не задваивали непрочитанные.
const lastSeenId = new Map<number, number>();

export function applyMessage(m: Message) {
  const chatId = Number(m.chat_id);
  if (!chatId) return;
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) {
    // чат был скрыт или это первое сообщение от нового собеседника — сервер его уже вернул
    loadChats();
    return;
  }
  if (m.id <= (lastSeenId.get(chatId) ?? 0)) return;
  lastSeenId.set(chatId, m.id);
  const own = m.sender_id === myId;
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
        applyMessage(e.message);
        break;
      case 'message_read':
        if (e.user_id === myId) patchChat(e.chat_id, { unread_count: 0 });
        else {
          const c = state.chats.find((x) => x.id === e.chat_id);
          if (c?.last_message?.is_own) patchChat(e.chat_id, { last_message: { ...c.last_message, own_is_read: true } });
        }
        break;
      case 'new_chat_created':
      case 'group_member_added': // состав или название группы поменялись
      case 'group_member_removed':
      case 'group_info_updated':
      case 'resync':
        loadChats();
        break;
      case 'group_chat_destroyed':
        removeChat(e.chat_id);
        break;
    }
  });
}

export function resetChats() {
  set({ chats: [], hasMore: false, error: null });
}

export function useChats() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    () => state,
  );
}
