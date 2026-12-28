import { withMyReaction } from '../reactions';

const r = (emoji: string, count: number, includes_me = false) => ({ emoji, count, includes_me });

test('первая реакция, та же — снять, другая — сменить (у человека одна)', () => {
  expect(withMyReaction([], '👍')).toEqual([r('👍', 1, true)]);
  expect(withMyReaction([r('👍', 1, true)], '👍')).toEqual([]);
  expect(withMyReaction([r('👍', 3, true)], '👍')).toEqual([r('👍', 2)]);
  expect(withMyReaction([r('👍', 1, true), r('🔥', 2)], '🔥')).toEqual([r('🔥', 3, true)]);
  expect(withMyReaction([r('👍', 2, true)], '❤️')).toEqual([r('👍', 1), r('❤️', 1, true)]);
});

test('чужие реакции не меняются на месте', () => {
  const list = [r('👍', 2)];
  withMyReaction(list, '👍');
  expect(list).toEqual([r('👍', 2)]);
});
