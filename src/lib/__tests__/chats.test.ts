import { applyMessage, getChat } from '../chats';

jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  api: jest.fn(async () => ({ chats: [{ id: 5, is_group: false, unread_count: 0, is_pinned: false, last_message: null, last_activity: '' }], has_more: false })),
}));

const msg = (id: number, extra = {}) =>
  ({ id, chat_id: 5, content: 'hi', sender_id: 2, sender_name: 'B', created_at: '', edited_at: null, is_own: false, is_read: false, has_attachment: false, attachment: null, reply_to: null, is_revoked: false, reactions: [], ...extra }) as any;

describe('applyMessage', () => {
  it('одно сообщение не считается дважды (new_message + message_notification), время подставляется', async () => {
    const { loadChats } = require('../chats');
    await loadChats();
    applyMessage(msg(100));
    applyMessage(msg(100));
    expect(getChat(5)?.unread_count).toBe(1);
    expect(getChat(5)?.last_activity).not.toBe(''); // событие сокета без created_at
    applyMessage(msg(99)); // более старое не трогает строку
    expect(getChat(5)?.unread_count).toBe(1);
  });
});

describe('снимок переписки из сокета', () => {
  it('новое сообщение дописывается в снимок msg_<id>, старое и без даты — нет', async () => {
    const { loadChats } = require('../chats');
    const { getCached, setCached, setCacheScope } = require('../cache');
    setCacheScope('https://srv', 1);
    await loadChats();
    setCached('msg_5', { chat: { id: 5 }, messages: [msg(200, { created_at: '2026-01-01T10:00:00Z' })], hasMore: false });
    applyMessage(msg(201, { created_at: '2026-01-01T10:01:00Z' }));
    applyMessage(msg(202)); // без created_at (часть message_notification) — не трогаем
    applyMessage(msg(150, { created_at: '2026-01-01T09:00:00Z' })); // старее снимка — не дописываем
    const ids = getCached('msg_5').messages.map((m: { id: number }) => m.id);
    expect(ids).toEqual([200, 201]);
  });
});
