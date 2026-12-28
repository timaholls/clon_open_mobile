import { useColorScheme } from 'react-native';
import { useSettings } from './settings';

// Палитра повторяет веб-мессенджер (static/css/messenger_tg.css): зелёный акцент,
// залитые контролы — #15803d (белый текст на #22c55e даёт контраст 2.3, тут 5.0).
const dark = {
  bg: '#0d1411',
  surface: '#151e19',
  surface2: '#1c2722',
  border: '#24312a',
  text: '#ecf3ee',
  textMuted: '#8fa198',
  accent: '#22c55e',
  accentFill: '#15803d',
  onAccent: '#ffffff',
  bubbleIn: '#1e2a24',
  bubbleOut: '#1a5c3d', // приглушённый зелёный: глаз не устаёт, галочки и текст читаются
  bubbleOutText: '#ffffff',
  bubbleOutMuted: 'rgba(255, 255, 255, 0.7)', // время и галочки в своём пузыре
  bubbleOutTick: '#4ade80', // «прочитано» в своём пузыре
  danger: '#ef4444',
  online: '#22c55e',
  // «стекло» поверх размытия (нижняя панель): подкраска и тонкая светлая кромка
  glass: 'rgba(21, 30, 25, 0.55)',
  glassEdge: 'rgba(255, 255, 255, 0.09)',
  glassStrong: 'rgba(21, 30, 25, 0.9)',
  press: 'rgba(255, 255, 255, 0.07)', // подсветка строки под пальцем (волна на Android)
};

const light: typeof dark = {
  bg: '#f3f6f4',
  surface: '#ffffff',
  surface2: '#eef2ef',
  border: '#dde5e0',
  text: '#111814',
  textMuted: '#62716a',
  accent: '#16a34a',
  accentFill: '#15803d',
  onAccent: '#ffffff',
  bubbleIn: '#ffffff',
  bubbleOut: '#c7edd7',
  bubbleOutText: '#0f2a1c',
  bubbleOutMuted: 'rgba(15, 42, 28, 0.6)',
  bubbleOutTick: '#15803d',
  danger: '#dc2626',
  online: '#16a34a',
  glass: 'rgba(255, 255, 255, 0.62)',
  glassEdge: 'rgba(0, 0, 0, 0.07)',
  glassStrong: 'rgba(255, 255, 255, 0.92)',
  press: 'rgba(15, 42, 28, 0.08)',
};

export type Colors = typeof dark;

export function useColors(): Colors {
  const system = useColorScheme();
  const { theme } = useSettings();
  const mode = theme === 'system' ? system : theme;
  return mode === 'light' ? light : dark;
}

export function useIsDark(): boolean {
  return useColors() === dark;
}

// --- дизайн-токены: все экраны берут размеры отсюда, чтобы приложение выглядело одним целым ---
/** Отступы — сетка 4 pt. Край экрана — md. */
export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
/** Скругления; к ним — borderCurve: 'continuous' (iOS-«сквиркл»). */
export const radius = { sm: 10, md: 14, lg: 20, xl: 28, full: 999 } as const;
/** Шрифтовая лестница: экраны не задают fontSize сами. */
export const font = {
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  headline: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 16, fontWeight: '400' },
  subhead: { fontSize: 14, fontWeight: '500' },
  caption: { fontSize: 11, fontWeight: '600' },
} as const;
export const shadow = {
  raised: '0 4px 14px rgba(0, 0, 0, 0.10)',
  floating: '0 10px 30px rgba(0, 0, 0, 0.22)',
} as const;
/** Пружины: press — сжатие под пальцем, release — возврат с лёгким перелётом, glide — переезд
 *  индикаторов, pop — появление меню и значков, sheet — крупные панели без перелёта. */
export const motion = {
  press: { damping: 22, stiffness: 520, mass: 0.6 },
  release: { damping: 13, stiffness: 340, mass: 0.6 },
  pop: { damping: 15, stiffness: 300, mass: 0.7 },
  sheet: { damping: 28, stiffness: 300, mass: 0.9 },
  glide: { damping: 22, stiffness: 260, mass: 0.9 },
} as const;
