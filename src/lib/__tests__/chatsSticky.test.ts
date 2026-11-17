// Прочитанный чат остаётся на месте (в группе непрочитанных), пока не отпустят: возврат из чата
// не должен перекладывать строки на глазах.
import { getChatList, loadChats, patchChat, releaseSticky } from '../chats';

jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  api: jest.fn(async () => ({
    chats: [
      { id: 1, is_group: false, unread_count: 2, is_pinned: false, last_message: null, last_activity: '2026-01-01' },
      { id: 2, is_group: false, unread_count: 0, is_pinned: false, last_message: null, last_activity: '2026-01-05' },
    ],
    has_more: false,
  })),
}));

const ids = () => getChatList().map((c) => c.id);

it('прочитали — на месте до releaseSticky', async () => {
  await loadChats();
  expect(ids()).toEqual([1, 2]); // непрочитанный выше более свежего прочитанного
  patchChat(1, { unread_count: 0 });
  expect(ids()).toEqual([1, 2]); // не уехал вниз
  releaseSticky();
  expect(ids()).toEqual([2, 1]); // теперь по времени
});
