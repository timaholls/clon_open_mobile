// Формы ответов /messenger/api/* — см. docs/API.md.

import type { Checklist } from './checklists';

export type AttachmentType = 'image' | 'video' | 'audio' | 'document' | 'other' | 'link' | 'checklist';

/** Размер и копии фото/видео (сервер, messenger/thumbs.py): width/height — оригинала, как он
 * показывается (поворот учтён), null — ещё не знаем; preview_url — 1280 для пузыря, thumb_url — 480 для сетки. */
type MediaFields = { thumb_url?: string | null; preview_url?: string | null; width?: number | null; height?: number | null };

/** Оригинал — url. */
export type Attachment = MediaFields & { url: string | null; name: string; type: AttachmentType; duration?: number | null };

export type Reaction = { emoji: string; count: number; includes_me: boolean };

/** Служебное сообщение (сервер, messenger/service_messages.py); content — тот же смысл текстом. */
export type MessageService =
  | { type: 'call'; call_id: string; kind: 'direct' | 'group'; video: boolean; status: 'ended' | 'missed' | 'declined' | 'cancelled'; duration: number }
  | {
      type: 'group_created' | 'member_added' | 'member_joined' | 'member_removed' | 'member_left';
      actor_id: number;
      actor_name: string;
      user_ids: number[];
      user_names: string[];
    };

export type Message = {
  id: number;
  content: string;
  sender_id: number;
  sender_name: string;
  created_at: string;
  edited_at: string | null;
  is_own: boolean;
  is_read: boolean;
  has_attachment: boolean;
  attachment: Attachment | null;
  reply_to: { id: number; sender_name: string; content: string } | null;
  is_revoked: boolean;
  reactions: Reaction[];
  read_by_users?: { id: number; name: string }[];
  chat_id?: number;
  /** общий id фото/видео одной пачки — подряд идущие одного автора склеиваются в альбом */
  album_id?: string | null;
  /** стикер: картинка без пузыря (type image, content '') */
  is_sticker?: boolean;
  /** звонок (карточка в пузыре) или состав группы (серая плашка по центру) */
  service?: MessageService | null;
  /** карточка чек-листа группы (attachment.type — checklist) */
  checklist?: Checklist | null;
  /** от служебного отправителя — показываем под колокольчиком, а не чатом */
  is_notice?: boolean;
  /** обращение в подразделение: кто обратился (сотрудникам линии — в «Чаты подразделения») */
  line_client_id?: number | null;
  /** только на клиенте: ещё не подтверждено сервером */
  pending?: boolean;
  /** только на клиенте: доля загруженного файла (0..1) у отправляемого вложения */
  progress?: number;
  /** только на клиенте: ключ строки, общий у пузыря-заглушки и подтверждённого сообщения */
  key?: string;
};

export type OtherUser = {
  id: number;
  name: string;
  username?: string;
  department?: string;
  avatar_letter: string;
  avatar_url: string;
  /** миниатюра 192 px (сервер, messenger/thumbs.py); '' — без аватара */
  avatar_thumb_url?: string;
  is_self: boolean;
  status: 'Online' | 'Offline';
  last_seen: string | null;
};

export type ChatItem = {
  id: number;
  is_group: boolean;
  unread_count: number;
  is_pinned: boolean;
  is_muted?: boolean;
  is_archived?: boolean;
  other_user?: OtherUser;
  title?: string;
  avatar_letter?: string;
  /** картинка группы (у личных — у other_user) */
  avatar_url?: string;
  avatar_thumb_url?: string;
  last_message: {
    content: string;
    created_at: string;
    is_own: boolean;
    has_attachment: boolean;
    attachment: Attachment | null;
    own_is_read?: boolean;
  } | null;
  last_activity: string;
  /** только на клиенте: кто сейчас печатает в этом чате (событие chat_typing) */
  typing?: string;
};

export type ChatInfo = {
  id: number;
  is_group: boolean;
  is_pinned: boolean;
  is_muted?: boolean;
  title?: string;
  members_count?: number;
  avatar_letter?: string;
  my_group_role?: 'creator' | 'admin' | 'member';
  other_user?: OtherUser;
  avatar_url?: string;
  avatar_thumb_url?: string;
  /** закреплённое сообщение чата (одно на чат, общее для всех) */
  pinned_message?: { id: number; text: string } | null;
  /** never | 1d | 7d | 14d | 30d */
  auto_delete_after?: string;
  group_auto_delete_for_all?: boolean;
};

export type UserShort = {
  id: number;
  full_name: string;
  username: string;
  department: string;
  avatar_letter: string;
  avatar_url: string;
  /** миниатюра 192 px (сервер, messenger/thumbs.py); '' — без аватара */
  avatar_thumb_url?: string;
};

export type GroupMember = {
  id: number;
  name: string;
  username: string;
  role: 'creator' | 'admin' | 'member';
  avatar_letter: string;
  avatar_url: string;
  /** миниатюра 192 px (сервер, messenger/thumbs.py); '' — без аватара */
  avatar_thumb_url?: string;
  department: string;
  is_online: boolean;
  last_seen_text: string;
};

export type Folder = { id: number; name: string; chat_count: number; unread_count: number; order: number };

export type ChatAttachmentItem = MediaFields & {
  id: number;
  url: string;
  /** видео: секунды; null — сервер ещё не узнал */
  duration?: number | null;
  name: string;
  type: AttachmentType;
  created_at: string;
  sender_name?: string;
};

/** Превью ссылки (сервер: /messenger/api/link-preview/). */
export type LinkPreview = { url: string; title?: string; description?: string; image?: string; site_name?: string };

/** Сообщение из поиска по всем чатам — с данными чата. */
export type FoundMessage = Message & {
  chat_id: number;
  chat_title?: string | null;
  is_group: boolean;
  chat_other_user?: { id: number; name: string; avatar_url?: string; avatar_thumb_url?: string } | null;
};

/** Звонок (сервер: /messenger/api/calls/*, события call_incoming/call_updated/call_ended). */
export type CallStatus = 'scheduled' | 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'cancelled';
export type CallMemberState = 'invited' | 'joined' | 'left' | 'declined' | 'missed';
export type CallPerson = { id: number; name: string; avatar_thumb_url?: string | null };
export type Call = {
  /** uuid */
  id: string;
  kind: 'direct' | 'group' | 'conference';
  title: string;
  chat_id: number | null;
  video: boolean;
  status: CallStatus;
  created_by: CallPerson;
  participants: (CallPerson & { state: CallMemberState; role: 'host' | 'member' })[];
  my_state: CallMemberState | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  /** секунды разговора; null — не состоялся */
  duration: number | null;
  scheduled_at: string | null;
  /** страница комнаты на сайте — ей и делятся */
  join_url: string;
};
