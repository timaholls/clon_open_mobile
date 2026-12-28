import { api } from '../api';
import { applyMessage, getChatList, initChatsSync, loadChats, subscribeHidden } from '../chats';
import type { Message } from '../types';
import { socket } from '../ws';

jest.mock('../api', () => ({ api: jest.fn(), ApiError: class extends Error {} }));
jest.mock('../ws', () => {
  const subs = new Set<any>();
  return { socket: { subscribe: (f: any) => (subs.add(f), () => subs.delete(f)), emit: (event: any) => subs.forEach((f) => f(event)) } };
});

const mockApi = api as jest.Mock;
const paths = () => mockApi.mock.calls.map((c) => c[0]);
const msg = (x: Partial<Message>) => ({ id: 1, sender_id: 5, content: 'текст', created_at: '2026-12-25T10:00:00Z', ...x }) as Message;

beforeEach(async () => {
  jest.useFakeTimers();
  mockApi.mockReset();
  mockApi.mockResolvedValue({ chats: [{ id: 7, is_group: true, unread_count: 0, is_pinned: false, last_message: null, last_activity: '' }], has_more: false, items: [], lines: [], unread: 0, waiting: 0 });
  initChatsSync(1);
  await loadChats();
  mockApi.mockClear();
});
afterEach(() => jest.useRealTimers());

test('служебное и обращение в подразделение не перезагружают список чатов', () => {
  applyMessage(msg({ id: 10, chat_id: 100, is_notice: true }));
  applyMessage(msg({ id: 11, chat_id: 101, line_client_id: 5 }));
  jest.advanceTimersByTime(1000);
  expect(paths().sort()).toEqual(['/messenger/api/lines/', '/messenger/api/notices/']);
});

test('своё обращение (клиент — я) остаётся обычным чатом', () => {
  applyMessage(msg({ id: 12, chat_id: 102, line_client_id: 1 }));
  jest.advanceTimersByTime(1000);
  expect(paths()).toEqual(['/messenger/api/user-chats/']);
});

test('реакция на моё сообщение поднимает чат с её текстом', () => {
  (socket as any).emit({ type: 'reaction_notification', chat_id: 7, preview: 'Анна: ❤️ на «текст»', created_at: '2026-12-25T11:00:00Z' });
  expect(getChatList()[0]).toMatchObject({ last_message: { content: 'Анна: ❤️ на «текст»' }, last_activity: '2026-12-25T11:00:00Z', unread_count: 0 });
});

test('скрытый список: пачка событий — одна перерисовка; чужое «в сети» не считается', () => {
  const draw = jest.fn();
  const off = subscribeHidden(draw);
  (socket as any).emit({ type: 'presence', user_id: 999, online: true }); // такого в списке нет
  jest.advanceTimersByTime(1500);
  expect(draw).not.toHaveBeenCalled();
  for (let id = 20; id < 25; id++) applyMessage(msg({ id, chat_id: 7 }));
  expect(draw).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1000);
  expect(draw).toHaveBeenCalledTimes(1);
  applyMessage(msg({ id: 30, chat_id: 7 }));
  off(); // экран снова виден или закрыт — отложенное не догоняет
  jest.advanceTimersByTime(2000);
  expect(draw).toHaveBeenCalledTimes(1);
});
