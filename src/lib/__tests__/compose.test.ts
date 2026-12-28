import { albumLayout, albumRun } from '../compose';
import { onlyEmoji } from '../emoji';
import type { Message } from '../types';

jest.mock('../api', () => ({ api: jest.fn() }));
jest.mock('../cache', () => ({ useCached: jest.fn() }));
jest.mock('../outbox', () => ({ newNonce: () => 'abcdefgh1234' }));

describe('альбом в ленте', () => {
  const m = (id: number, album: string | null, sender = 1, type = 'image') =>
    ({ id, album_id: album, sender_id: sender, is_revoked: false, attachment: { type } }) as unknown as Message;
  it('подряд, один автор и album_id, только фото/видео', () => {
    const list = [m(1, 'a'), m(2, 'a', 1, 'video'), m(3, 'a', 2), m(4, 'b'), m(5, 'b', 1, 'document'), m(6, null)];
    expect(list.map((_, i) => albumRun(list, i))).toEqual([2, 1, 1, 1, 1, 1]);
  });
  it('не больше 10', () => {
    const list = Array.from({ length: 12 }, (_, i) => m(i, 'a'));
    expect(albumRun(list, 0)).toBe(10);
  });
});

describe('крупные эмодзи', () => {
  it.each([
    ['👍', 1],
    ['❤️ ❤️', 2],
    ['👨‍👩‍👧', 1],
    ['🇷🇺', 1],
    ['👍🏽👍🏽👍🏽', 3],
    ['👍👍👍👍', 0],
    ['привет 👍', 0],
    ['1', 0],
    ['', 0],
  ])('%s → %i', (s, n) => expect(onlyEmoji(s)).toHaveLength(n));
});

describe('сетка альбома', () => {
  const rows = (n: number) => albumLayout(Array(n).fill(1), 300).map((r) => r.length);
  it('ряды', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 10].map(rows)).toEqual([[1], [2], [1, 2], [2, 2], [2, 3], [3, 3], [2, 2, 3], [2, 2, 3, 3]]);
  });
  it('ряд ровно во всю ширину', () => {
    for (const r of albumLayout([1.5, 0.7, 1, 1.33, 0.56], 301)) expect(r.reduce((a, c) => a + c.w, 0) + 2 * (r.length - 1)).toBe(301);
  });
});
