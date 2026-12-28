import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { getSettings } from './settings';

/**
 * Тактильный отклик — один словарь на всё приложение (выключается в «Уведомлениях»):
 *   press   — нажали кнопку или строку;
 *   tick    — переключили вкладку, сегмент, выбрали реакцию из ряда;
 *   toggle  — тумблер;
 *   tap     — удержание: открылось меню, началась запись;
 *   success — получилось (отправлено, скопировано); fail — не вышло.
 * Android — системный отклик касания (performHapticFeedback, учитывает настройку телефона), а не
 * моторный «бззз» Vibrator-API, который даёт impactAsync.
 */
const A = Haptics.AndroidHaptics;
type Effect = Haptics.AndroidHaptics;

const android = Platform.OS === 'android';
// Segment_Tick и Toggle_* есть с Android 14, Confirm/Reject — с Android 11: на старых модуль
// отклоняет вызов, и отклика не было совсем. Запасной эффект есть на любой версии.
const missing = new Set<Effect>();

function play(effect: Effect, fallback: Effect, ios: () => Promise<void>) {
  if (!getSettings().vibration) return;
  if (!android) {
    ios().catch(() => {});
    return;
  }
  if (missing.has(effect)) {
    Haptics.performAndroidHapticsAsync(fallback).catch(() => {});
    return;
  }
  Haptics.performAndroidHapticsAsync(effect).catch(() => {
    missing.add(effect);
    Haptics.performAndroidHapticsAsync(fallback).catch(() => {});
  });
}

export const press = () => play(A.Context_Click, A.Virtual_Key, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft));
export const tick = () => play(A.Segment_Tick, A.Clock_Tick, () => Haptics.selectionAsync());
export const toggle = (on: boolean) => play(on ? A.Toggle_On : A.Toggle_Off, A.Clock_Tick, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
export const tap = () => play(A.Long_Press, A.Long_Press, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
export const success = () => play(A.Confirm, A.Context_Click, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const fail = () => play(A.Reject, A.Long_Press, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
