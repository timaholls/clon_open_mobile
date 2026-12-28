import type { Message } from './types';

type Reactions = Message['reactions'];

/**
 * Реакции сообщения после моего нажатия — то же правило, что на сервере (message_reaction_api): у
 * человека одна реакция; та же — снять, другая — сменить. Показываем сразу, не дожидаясь ответа.
 */
export function withMyReaction(list: Reactions, emoji: string): Reactions {
  const mine = list.find((r) => r.includes_me)?.emoji;
  const out = list.map((r) => (r.includes_me ? { ...r, count: r.count - 1, includes_me: false } : r)).filter((r) => r.count > 0);
  if (mine === emoji) return out;
  return out.some((r) => r.emoji === emoji)
    ? out.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, includes_me: true } : r))
    : [...out, { emoji, count: 1, includes_me: true }];
}

// Только что поставленная реакция: её плашка проигрывает анимацию (у истории — стоит).
let fresh: { id: number; emoji: string; at: number } | null = null;
export const markFreshReaction = (id: number, emoji: string) => {
  fresh = { id, emoji, at: Date.now() };
};
export const isFreshReaction = (id: number, emoji: string) => !!fresh && fresh.id === id && fresh.emoji === emoji && Date.now() - fresh.at < 1500;
