import * as Font from 'expo-font';
import { useSyncExternalStore } from 'react';
import { Platform, type TextStyle } from 'react-native';
import { fieldInFont } from './emoji';

// Все эмодзи — одним файлом-шрифтом (scripts/emoji-font.py): одинаковые на любом телефоне, рисуются как
// буквы, без картинки на каждый. Не загрузился — остаются системные.
const NAME = 'ChatEmoji';
let ready = false; // загружен или не вышло: ждать больше нечего
let loaded = false;
const subs = new Set<() => void>();

const go = () => {
  ready = true;
  subs.forEach((f) => f());
};

export function loadEmojiFont() {
  // iOS сборщик берёт emoji.ios.ttf: у систем разные форматы цветных шрифтов
  Font.loadAsync({ [NAME]: require('../../assets/emoji/emoji.ttf') })
    .then(() => void (loaded = true))
    .catch((e) => console.warn('[emoji]', e?.message))
    .finally(go);
  setTimeout(go, 2500); // завис — приложение важнее эмодзи
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** Экраны ждут шрифт (доли секунды под заставкой): иначе эмодзи сменились бы на глазах. */
export const useEmojiFontReady = () => useSyncExternalStore(subscribe, () => ready);

/** Стиль куска текста с эмодзи; жирность и курсив соседних букв картинкам ни к чему, цвет — без прозрачности. */
export const emojiStyle = (): TextStyle | undefined => (loaded ? { fontFamily: NAME, fontWeight: 'normal', fontStyle: 'normal', color: '#000' } : undefined);

/**
 * Поле ввода. Наш шрифт — только когда в тексте есть эмодзи, и все они в нём есть. На iOS — нет: буквы
 * там сменились бы с системных на Helvetica, а эмодзи Apple и так хороши.
 */
export const fieldFont = (text: string): TextStyle | undefined => (loaded && Platform.OS === 'android' && fieldInFont(text) ? { fontFamily: NAME } : undefined);
