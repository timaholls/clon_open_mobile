import { fieldInFont, fontText, inFont, onlyEmoji, splitEmoji } from '../emoji';
import { EMOJI_ANIMATED, EMOJI_GROUPS } from '../emojiData';

test('сообщение только из 1–3 эмодзи', () => {
  expect(onlyEmoji('👍')).toEqual(['👍']);
  expect(onlyEmoji(' ❤️ 🔥 ')).toEqual(['❤️', '🔥']);
  expect(onlyEmoji('👍👍👍👍')).toEqual([]);
  expect(onlyEmoji('да 👍')).toEqual([]);
  expect(onlyEmoji('')).toEqual([]);
});

test('текст режется без потерь, без эмодзи — null', () => {
  expect(splitEmoji('Привет, 5 минут')).toBeNull();
  const s = 'Ура🎉 ❤️! 👨‍👩‍👧 👍🏽 🇷🇺';
  const parts = splitEmoji(s)!;
  expect(parts.map((p) => p.text).join('')).toBe(s);
  expect(parts.filter((p) => p.emoji).map((p) => p.text)).toEqual(['🎉', '❤️', '👨‍👩‍👧', '👍🏽', '🇷🇺']);
});

test('флаги, метки и знаки текста', () => {
  expect(splitEmoji('🇷🇺')).toEqual([{ text: '🇷🇺', emoji: true }]);
  expect(onlyEmoji('🏴󠁧󠁢󠁥󠁮󠁧󠁿')).toEqual(['🏴󠁧󠁢󠁥󠁮󠁧󠁿']);
  expect(onlyEmoji('™')).toEqual([]);
  expect([inFont('™'), inFont('™️'), inFont('👍🏽'), inFont('👩🏽‍💻')]).toEqual([false, true, true, false]);
});

test('текст для шрифта: знакам — U+FE0F, цифра в рамке — своим знаком', () => {
  expect(fontText('🤷‍♂')).toBe('🤷‍♂️');
  expect(fontText('❤️')).toBe('❤');
  expect(fontText('1️⃣')).toBe('\u{F0001}');
});

test('поле ввода: наш шрифт — только если в нём есть все эмодзи', () => {
  expect(['привет', 'да 👍', '🇷🇺 и 5™ 🎉', '🙋‍♀️', 'ок 1️⃣', '👩🏽‍💻', '🤷‍♂'].map(fieldInFont)).toEqual([false, true, true, true, false, false, false]);
});

test('все эмодзи панели и анимированные есть в шрифте', () => {
  expect(EMOJI_GROUPS.flatMap((g) => g.list).filter((e) => !inFont(e))).toEqual([]);
  expect(Object.keys(EMOJI_ANIMATED).filter((e) => !inFont(e))).toEqual([]);
});
