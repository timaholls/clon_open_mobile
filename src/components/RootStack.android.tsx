import { CardStyleInterpolators, Stack, TransitionSpecs, type StackNavigationOptions } from 'expo-router/js-stack';

/**
 * Стопка экранов на Android — на JS (expo-router/js-stack), а не родная: родная не умеет свайп назад.
 * Экран едет за пальцем из любого места, как в Telegram; движение считает нативный драйвер Animated,
 * JS занят только началом и концом. Ответ на сообщение — свайп влево, поэтому они не мешают друг другу.
 */
export const RootStack = Stack;

type Criteria = { gestureDirection: 'horizontal' | 'horizontal-inverted' | 'vertical' | 'vertical-inverted' };
// Когда жест начинается, стопка задаёт свойствами gesture-handler 1.x (minOffsetX, maxDeltaY): версия 2 их
// не знает и молча отбрасывает — жест включался бы от движения в любую сторону, то есть при прокрутке
// ленты. Настройки для этого нет, поэтому подменяем функцию: Card берёт её из модуля при каждом
// рендере (тест rootStack.test.ts ловит, если в новой версии это изменится).
// 14 против 8 у прокрутки: вертикальный список и горизонтальный ряд, если листают их, успевают первыми.
export const swipeBack = ({ gestureDirection }: Criteria) =>
  gestureDirection === 'horizontal' ? { activeOffsetX: 14, failOffsetX: -8, failOffsetY: [-14, 14] } : { activeOffsetY: 14, failOffsetX: [-14, 14] };
// eslint-disable-next-line @typescript-eslint/no-require-imports -- import * нельзя изменить
const criteria = require('expo-router/build/react-navigation/stack/utils/gestureActivationCriteria');
criteria.gestureActivationCriteria = swipeBack;

const spec = { open: TransitionSpecs.TransitionIOSSpec, close: TransitionSpecs.TransitionIOSSpec };

/** Упрощённая графика — экраны сменяются без анимации, и вести за пальцем нечего. */
export const stackOptions = (bg: string, still: boolean): StackNavigationOptions => ({
  headerShown: false,
  cardStyle: { backgroundColor: bg },
  animation: still ? 'none' : 'default',
  gestureEnabled: !still,
  gestureDirection: 'horizontal',
  transitionSpec: spec,
  cardStyleInterpolator: CardStyleInterpolators.forHorizontalIOS,
});

// окна с формой и звонок — снизу; случайным свайпом не закрываются, чтобы не потерять набранное
const UP: StackNavigationOptions = {
  presentation: 'modal',
  gestureEnabled: false,
  gestureDirection: 'vertical',
  cardStyleInterpolator: CardStyleInterpolators.forVerticalIOS,
};
export const MODAL = UP;
export const CALL = UP;
