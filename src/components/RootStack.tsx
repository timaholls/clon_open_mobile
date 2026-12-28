import { Stack } from 'expo-router';

/**
 * Корневая стопка экранов. iOS — родная: «пуш» и свайп назад от края даёт система
 * (fullScreenGestureEnabled не ставим — он подменяет анимацию упрощённой).
 * Android — RootStack.android.tsx: у родной стопки там свайпа назад нет.
 */
export const RootStack = Stack;

/** Упрощённая графика — экраны сменяются без анимации: на слабом телефоне это и есть «быстро». */
export const stackOptions = (bg: string, still: boolean) =>
  ({ headerShown: false, contentStyle: { backgroundColor: bg }, animation: still ? 'none' : 'default' }) as const;

export const MODAL = { presentation: 'modal' } as const;
/** Звонок — снизу на весь экран и без свайпа назад: сбросить его можно только кнопкой. */
export const CALL = { presentation: 'fullScreenModal', gestureEnabled: false, animation: 'slide_from_bottom' } as const;
