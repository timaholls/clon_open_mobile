import { api, formFile } from './api';
import { timeOf } from './format';
import type { ChatItem, Message } from './types';

/**
 * Куда отправлять. Тонкость сервера: send-message с chat_id работает только для групп
 * (get_object_or_404(..., is_group=True)), личный чат адресуется receiver_id собеседника.
 */
export type Target = { chatId: number; isGroup: boolean; receiverId?: number };

// Pick: подходит и строка списка, и ChatInfo открытого чата
export const targetOfChat = (c: Pick<ChatItem, 'id' | 'is_group' | 'other_user'>, myId: number): Target => ({
  chatId: c.id,
  isGroup: c.is_group,
  receiverId: c.is_group ? undefined : c.other_user?.is_self ? myId : c.other_user?.id,
});

type SendOpts = {
  content?: string;
  replyTo?: number | null;
  forwardFrom?: number | null;
  file?: { uri: string; name: string; mimeType: string };
  /** client_nonce: повтор с тем же ключом сервер второй раз не сохраняет (ответ на первую попытку мог потеряться) */
  nonce?: string;
  /** общий id фото/видео одной пачки (альбом) — docs/API.md */
  albumId?: string;
};

export async function sendMessage(t: Target, o: SendOpts): Promise<Message> {
  const addr = t.isGroup ? { chat_id: t.chatId } : { receiver_id: t.receiverId };
  let r: { message: Message };
  if (o.file) {
    const form = new FormData();
    Object.entries(addr).forEach(([k, v]) => form.append(k, String(v)));
    if (o.content) form.append('content', o.content);
    if (o.replyTo) form.append('reply_to_message_id', String(o.replyTo));
    if (o.nonce) form.append('client_nonce', o.nonce);
    if (o.albumId) form.append('album_id', o.albumId);
    form.append('attachment', await formFile(o.file.uri, o.file.name, o.file.mimeType));
    r = await api('/messenger/api/send-message/', { form });
  } else {
    r = await api('/messenger/api/send-message/', {
      json: {
        ...addr,
        content: o.content ?? '',
        reply_to_message_id: o.replyTo || null,
        forward_from_message_id: o.forwardFrom || null,
        client_nonce: o.nonce, // undefined в JSON не попадёт
        album_id: o.albumId, // пересылка альбома — новым альбомом
      },
    });
  }
  return r.message;
}

/** Текст пересылки как на сайте: «Переслано от … · время» + тело (сервер требует непустой content). */
export function forwardText(m: Message) {
  let body = (m.content || '').trim();
  if (!body && m.attachment?.type === 'link' && m.attachment.url) body = m.attachment.url;
  if (!body && m.has_attachment) body = 'Вложение:';
  if (!body) body = '(пустое сообщение)';
  return `Переслано от ${m.sender_name} · ${timeOf(m.created_at)}\n${body}`;
}

/** Сервер пересылает файл тем же объектом хранилища, но не ссылки и не чек-листы. */
export const forwardsFile = (m: Message) =>
  m.has_attachment && !!m.attachment && m.attachment.type !== 'link' && m.attachment.type !== 'checklist';
