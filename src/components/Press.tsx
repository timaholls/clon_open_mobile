import { type ReactNode, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import * as haptics from '@/lib/haptics';
import { motion, useColors } from '@/lib/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Base = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  ref?: Ref<View>;
  /** отклик вибрацией на нажатие; none — если его даёт само действие */
  haptic?: 'press' | 'tick' | 'none';
};

const buzz = (kind: Base['haptic']) => {
  if (kind === 'tick') haptics.tick();
  else if (kind !== 'none') haptics.press();
};

/**
 * Кнопка приложения: под пальцем сжимается и чуть гаснет на пружине (UI-поток, не ждёт JS), а при
 * отпускании возвращается с лёгким перелётом; срабатывание — щелчок вибрацией. Прямые Pressable —
 * только для подложек «закрыть по тапу мимо» и пузырей (у них своё удержание).
 */
export function Press({ style, scaleTo = 0.92, dim = 0.8, haptic = 'press', onPress, onPressIn, onPressOut, ...props }: Base & { scaleTo?: number; dim?: number }) {
  const p = useSharedValue(0);
  // своя прозрачность (выключенная кнопка) умножается, а не затирается
  const base = StyleSheet.flatten(style)?.opacity;
  const o = typeof base === 'number' ? base : 1;
  const anim = useAnimatedStyle(() => ({ opacity: o * (1 - (1 - dim) * p.get()), transform: [{ scale: 1 - (1 - scaleTo) * p.get() }] }));
  return (
    <AnimatedPressable
      {...props}
      onPress={
        onPress
          ? (e: GestureResponderEvent) => {
              buzz(haptic);
              onPress(e);
            }
          : undefined
      }
      onPressIn={(e: GestureResponderEvent) => {
        p.set(withSpring(1, motion.press));
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        p.set(withSpring(0, motion.release));
        onPressOut?.(e);
      }}
      style={[style, anim]}
    />
  );
}

/**
 * Строка списка: подсветка под пальцем, как в системе, — на Android волна от точки касания, на iOS
 * фон, который проявляется сразу, а гаснет мягко. Задержка короткая: при прокрутке строки не мигают.
 */
export function RowPress({ style, haptic = 'press', highlight, onPress, onPressIn, onPressOut, children, ...props }: Base & { highlight?: string }) {
  const c = useColors();
  const p = useSharedValue(0);
  const lit = useAnimatedStyle(() => ({ opacity: p.get() }));
  return (
    <Pressable
      unstable_pressDelay={60}
      android_ripple={{ color: highlight ?? c.press }}
      {...props}
      onPress={
        onPress
          ? (e) => {
              buzz(haptic);
              onPress(e);
            }
          : undefined
      }
      onPressIn={(e) => {
        if (!android) p.set(withTiming(1, { duration: 60 }));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (!android) p.set(withTiming(0, { duration: 260 }));
        onPressOut?.(e);
      }}
      style={style}
    >
      {android ? null : <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: highlight ?? c.press }, lit]} />}
      {children}
    </Pressable>
  );
}

const android = Platform.OS === 'android';
