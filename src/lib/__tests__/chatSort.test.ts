import { sortChats } from '../chats';

const chat = (id: number, extra = {}) =>
  ({ id, is_group: true, title: `t${id}`, unread_count: 0, is_pinned: false, last_message: null, last_activity: `2026-01-0${id}`, ...extra }) as any;

// порядок — как у сервера (_chat_list_sort_key), иначе страницы списка «поедут»
describe('sortChats', () => {
  const list = [chat(1, { title: 'Бета' }), chat(2, { title: 'альфа', unread_count: 3 }), chat(3, { title: 'Гамма' }), chat(4, { title: 'Яблоко', is_pinned: true })];
  it('закреплённые, затем непрочитанные, внутри — по активности', () => {
    expect(sortChats(list).map((c) => c.id)).toEqual([4, 2, 3, 1]);
  });
});
