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
  bubbleOut: '#1f6f4a',
  bubbleOutText: '#ffffff',
  danger: '#ef4444',
  online: '#22c55e',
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
  danger: '#dc2626',
  online: '#16a34a',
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
