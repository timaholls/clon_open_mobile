import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { getSettings } from './settings';

/**
 * Функция с постоянной ссылкой, которая всегда зовёт свежую версию.
 * Нужна для memo-строк списков: стрелка в renderItem на каждом рендере экрана
 * перерисовывала все сообщения/чаты (например, на каждое «печатает…»).
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/**
 * Лёгкий тактильный отклик — если вибрация не выключена в настройках.
 * Android — системный отклик касания (performHapticFeedback, учитывает настройку телефона),
 * а не моторный «бззз» Vibrator-API, который даёт impactAsync.
 */
export function tap() {
  if (!getSettings().vibration) return;
  (Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press)
    : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  ).catch(() => {});
}

/** Едва заметный «щелчок» — переключение вкладок и сегментов. */
export function tick() {
  if (!getSettings().vibration) return;
  (Platform.OS === 'android' ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Segment_Tick) : Haptics.selectionAsync()).catch(() => {});
}

