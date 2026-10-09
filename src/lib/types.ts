// Формы ответов /messenger/api/* — см. docs/API.md.

export type AttachmentType = 'image' | 'video' | 'audio' | 'document' | 'other' | 'link' | 'checklist';

export type Attachment = { url: string | null; name: string; type: AttachmentType };

export type Reaction = { emoji: string; count: number; includes_me: boolean };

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
  /** только на клиенте: ещё не подтверждено сервером */
  pending?: boolean;
};

export type OtherUser = {
  id: number;
  name: string;
  username?: string;
  department?: string;
  avatar_letter: string;
  avatar_url: string;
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
  other_user?: OtherUser;
  title?: string;
  avatar_letter?: string;
  last_message: {
    content: string;
    created_at: string;
    is_own: boolean;
    has_attachment: boolean;
    attachment: Attachment | null;
    own_is_read?: boolean;
  } | null;
  last_activity: string;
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
};

export type UserShort = {
  id: number;
  full_name: string;
  username: string;
  department: string;
  avatar_letter: string;
  avatar_url: string;
};

export type GroupMember = {
  id: number;
  name: string;
  username: string;
  role: 'creator' | 'admin' | 'member';
  avatar_letter: string;
  avatar_url: string;
  department: string;
  is_online: boolean;
  last_seen_text: string;
};

export type Folder = { id: number; name: string; chat_count: number; unread_count: number; order: number };

export type ChatAttachmentItem = {
  id: number;
  url: string;
  name: string;
  type: AttachmentType;
  created_at: string;
  sender_name?: string;
};
