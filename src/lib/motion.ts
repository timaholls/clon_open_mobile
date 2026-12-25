import { useReducedMotion } from 'react-native-reanimated';
import { useSettings } from './settings';

/**
 * Движение выключено: в системе («Уменьшение движения») или в приложении («Упрощённая графика»).
 * Отдельно от hooks.ts: тот грузят тесты lib/ без Reanimated.
 */
export function useLowMotion() {
  const system = useReducedMotion();
  const { lite } = useSettings();
  return system || lite;
}
