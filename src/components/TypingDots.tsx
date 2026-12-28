import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';

/** Три точки, которые бегут волной. Одно общее значение на все три, UI-поток. */
function Dot({ p, i, color, size }: { p: SharedValue<number>; i: number; color: string; size: number }) {
  const style = useAnimatedStyle(() => {
    // фаза точки: гребень волны проходит по ним по очереди
    const w = Math.max(0, Math.sin((p.get() - i * 0.16) * Math.PI * 2));
    return { opacity: 0.35 + 0.65 * w, transform: [{ translateY: -w * size * 0.6 }] };
  });
  return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} />;
}

/** «печатает» с живыми точками — в шапке чата и в строке списка. */
export function Typing({ who, color, fontSize = 13 }: { who?: string; color: string; fontSize?: number }) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.set(withRepeat(withTiming(1, { duration: 1100, easing: Easing.linear }), -1));
  }, [p]);
  const size = Math.round(fontSize * 0.27);
  return (
    <Animated.View entering={FadeIn.duration(160)} style={styles.row} accessibilityLabel={who ? `${who} печатает` : 'печатает'}>
      <Text style={{ color, fontSize, flexShrink: 1 }} numberOfLines={1}>
        {who ? `${who} печатает` : 'печатает'}
      </Text>
      <View style={[styles.dots, { gap: size * 0.7 }]}>
        {[0, 1, 2].map((i) => (
          <Dot key={i} p={p} i={i} color={color} size={size} />
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  dots: { flexDirection: 'row', alignItems: 'flex-end', marginLeft: 4, marginTop: 3 },
});
