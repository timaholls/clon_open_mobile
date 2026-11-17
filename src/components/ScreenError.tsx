import { Ionicons } from '@expo/vector-icons';
import { router, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { reportError } from '@/lib/monitoring';
import { useColors } from '@/lib/theme';

/**
 * Ошибка в экране — не белый экран и не падение всего приложения: «Что-то пошло не так» с
 * «Повторить» и «Назад», вкладки и навигация остаются. Ошибка уходит в Sentry (если задан DSN).
 * Подключена в корневом _layout: screenErrorBoundary — для экранов, ErrorBoundary — для корня.
 */
export function ScreenError({ error, retry }: ErrorBoundaryProps) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  useEffect(() => reportError(error), [error]);
  return (
    <View style={[styles.wrap, { backgroundColor: c.bg }]} accessibilityRole="alert">
      <View style={[styles.icon, { backgroundColor: c.surface2 }]}>
        <Ionicons name="alert-circle-outline" size={34} color={c.textMuted} />
      </View>
      <Text style={[styles.title, { color: c.text }]}>Что-то пошло не так</Text>
      <Text style={[styles.text, { color: c.textMuted }]}>Экран не открылся. Попробуйте ещё раз — мы уже знаем об ошибке.</Text>
      <Pressable
        disabled={busy}
        onPress={() => {
          setBusy(true);
          retry().finally(() => setBusy(false));
        }}
        style={({ pressed }) => [styles.btn, { backgroundColor: c.accentFill, opacity: pressed || busy ? 0.7 : 1 }]}
      >
        <Text style={styles.btnText}>Повторить</Text>
      </Pressable>
      {router.canGoBack() ? (
        <Pressable onPress={() => router.back()} hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, marginTop: 14 })}>
          <Text style={{ color: c.accent, fontSize: 16, fontWeight: '600' }}>Назад</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  icon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  text: { fontSize: 15, textAlign: 'center', marginTop: 8, marginBottom: 24, lineHeight: 21 },
  btn: { height: 48, borderRadius: 14, paddingHorizontal: 32, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
