import { sortChats } from '../chats';

const chat = (id: number, extra = {}) =>
  ({ id, is_group: true, title: `t${id}`, unread_count: 0, is_pinned: false, last_message: null, last_activity: `2026-01-0${id}`, ...extra }) as any;

// порядок — как у сервера (_chat_list_sort_key), иначе страницы списка «поедут»
describe('sortChats', () => {
  const list = [chat(1, { title: 'Бета' }), chat(2, { title: 'альфа', unread_count: 3 }), chat(3, { title: 'Гамма' }), chat(4, { title: 'Яблоко', is_pinned: true })];
  const ids = (mode: any) => sortChats(list, mode).map((c) => c.id);

  it('закреплённые первыми в любом режиме', () => {
    expect(ids('activity')).toEqual([4, 3, 2, 1]);
    expect(ids('unread')).toEqual([4, 2, 3, 1]);
    expect(ids('name')).toEqual([4, 2, 1, 3]); // без учёта регистра
  });
});
