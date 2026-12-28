import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '@/components/ui';
import { tick } from '@/lib/haptics';
import { useLowMotion } from '@/lib/motion';
import { font, motion, radius, useColors, useIsDark } from '@/lib/theme';

export type TabKey = 'index' | 'calls' | 'contacts' | 'settings';
export type TabItem = { key: TabKey; label: string; icon: IconName; badge?: string };

const BAR_H = 68;
const LENS_INSET = 6;

/** Сколько места снизу оставить спискам вкладок: панель лежит поверх низа экрана. */
export function useTabBarSpace() {
  const insets = useSafeAreaInsets();
  return BAR_H + insets.bottom + 12;
}

/**
 * Нижняя панель — сплошная, на всю ширину, прижата к низу (под ней ничего не просвечивает):
 * линза активной вкладки переезжает на пружине, иконка — заливкой, щелчок вибрацией.
 */
export function GlassTabBar({
  tabs,
  active,
  onPress,
}: {
  tabs: TabItem[];
  active: TabKey;
  onPress: (key: TabKey) => void;
}) {
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const reduce = useLowMotion();
  const keyboard = useKeyboardState((s) => s.isVisible);
  const [w, setW] = useState(0);
  const slot = w / tabs.length;
  const index = Math.max(0, tabs.findIndex((t) => t.key === active));
  const x = useSharedValue(0);

  useEffect(() => {
    if (!slot) return;
    const to = index * slot;
    x.set(reduce ? to : withSpring(to, motion.glide));
  }, [index, slot, reduce, x]);
  const lens = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  // клавиатура открыта (поиск) — панель не висит над ней
  if (keyboard) return null;

  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom, backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.bar}>
        <View style={styles.row} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {slot ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.lens, { width: slot - LENS_INSET * 2, backgroundColor: `${c.accent}${dark ? '29' : '1f'}` }, lens]}
            />
          ) : null}
          {tabs.map((t) => (
            <Tab
              key={t.key}
              item={t}
              focused={t.key === active}
              onPress={() => {
                if (t.key !== active) tick();
                onPress(t.key);
              }}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

function Tab({ item, focused, onPress }: { item: TabItem; focused: boolean; onPress: () => void }) {
  const c = useColors();
  const s = useSharedValue(1);
  const press = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  const hop = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    // первый показ панели — без прыжка
    if (!first.current && focused) hop.set(withSequence(withTiming(1, { duration: 90 }), withSpring(0, motion.release)));
    first.current = false;
  }, [focused, hop]);
  const icon = useAnimatedStyle(() => ({ transform: [{ translateY: -3 * hop.get() }, { scale: 1 + 0.12 * hop.get() }] }));
  const color = focused ? c.accent : c.textMuted;
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => s.set(withSpring(0.88, motion.press))}
      onPressOut={() => s.set(withSpring(1, motion.release))}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={item.badge ? `${item.label}, ${item.badge} непрочитанных` : item.label}
      style={styles.tab}
    >
      <Animated.View style={[styles.tabInner, press]}>
        <Animated.View style={icon}>
          <Ionicons name={focused ? item.icon : (`${item.icon}-outline` as IconName)} size={24} color={color} />
          {item.badge ? (
            <View style={[styles.badge, { backgroundColor: c.accentFill, borderColor: c.bg }]}>
              <Text style={[styles.badgeText, { color: c.onAccent }]}>{item.badge}</Text>
            </View>
          ) : null}
        </Animated.View>
        <Text style={[font.caption, { color, fontSize: 12, fontWeight: focused ? '600' : '500' }]} numberOfLines={1}>
          {item.label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // скругление сверху — как у листа; на планшете вкладки не растягиваются на всю ширину
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderTopWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
  bar: { width: '100%', maxWidth: 520, height: BAR_H, paddingHorizontal: 8 },
  row: { flex: 1, flexDirection: 'row' },
  lens: { position: 'absolute', top: LENS_INSET, bottom: LENS_INSET, left: LENS_INSET, borderRadius: radius.full },
  tab: { flex: 1 },
  tabInner: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  badge: {
    position: 'absolute',
    top: -4,
    left: 14,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
