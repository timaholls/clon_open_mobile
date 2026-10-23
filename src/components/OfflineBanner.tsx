import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useOnline } from '@/lib/net';
import { useColors } from '@/lib/theme';

/** Тонкая плашка «нет сети»: в потоке вёрстки, под шапкой экрана. */
export function OfflineBanner() {
  const c = useColors();
  const online = useOnline();
  const [show, setShow] = useState(false);
  // переход Wi-Fi ↔ мобильная сеть на секунду даёт «нет подключения» — не мигаем
  useEffect(() => {
    const t = setTimeout(() => setShow(!online), online ? 0 : 1200);
    return () => clearTimeout(t);
  }, [online]);
  if (!show) return null;
  return (
    <Animated.View
      entering={FadeInUp.duration(200)}
      exiting={FadeOutUp.duration(200)}
      style={[styles.bar, { backgroundColor: c.surface2, borderBottomColor: c.border }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Ionicons name="cloud-offline-outline" size={15} color={c.textMuted} />
      <Text style={[styles.text, { color: c.textMuted }]} numberOfLines={1}>
        Нет сети — показаны сохранённые данные
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { fontSize: 12.5, fontWeight: '600' },
});
