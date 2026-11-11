import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WALLPAPERS, WallpaperFill } from '@/components/ChatWallpaper';
import { Button, Card, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { FONT_SCALES, THEMES, useSettings } from '@/lib/settings';
import { useColors, useIsDark } from '@/lib/theme';

const THEME_ICONS = { dark: 'moon-outline', light: 'sunny-outline', system: 'phone-portrait-outline' } as const;

// Короткая сторона не больше 1280 px: оригинал на 12 Мп декодировался бы под каждым открытым
// чатом, а в браузере data:-адрес лёг бы в localStorage (лимит ~5 МБ).
async function saveWallpaper(a: ImagePicker.ImagePickerAsset): Promise<string> {
  let ctx = ImageManipulator.manipulate(a.uri);
  if (Math.min(a.width, a.height) > 1280) ctx = ctx.resize(a.width <= a.height ? { width: 1280 } : { height: 1280 });
  const web = Platform.OS === 'web';
  const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: web });
  // в браузере файлов нет, а blob:-адрес пикера умирает с перезагрузкой страницы
  if (web) return `data:image/jpeg;base64,${out.base64}`;
  // из кэша (его чистит система) — в документы; имя новое, чтобы expo-image не показал старое фото
  const dest = new File(Paths.document, `wallpaper_${Date.now()}.jpg`);
  await new File(out.uri).move(dest);
  // только имя: абсолютный путь на iOS меняется с обновлением приложения (новый UUID контейнера)
  return dest.name;
}

function removeWallpaperFile(uri: string) {
  if (!uri || uri.startsWith('data:')) return;
  try {
    const f = uri.startsWith('file:') ? new File(uri) : new File(Paths.document, uri);
    if (f.exists) f.delete();
  } catch {}
}

/** Оформление: тема, размер текста сообщений, фон чатов — с живым превью. */
export default function Appearance() {
  const c = useColors();
  const dark = useIsDark();
  const s = useSettings();
  const [busy, setBusy] = useState(false);
  const k = s.messageFontScale;
  const step = Math.max(0, FONT_SCALES.findIndex((x) => x === k));
  const setStep = (i: number) => {
    const v = FONT_SCALES[Math.min(FONT_SCALES.length - 1, Math.max(0, i))];
    if (v !== k) s.update({ messageFontScale: v });
  };

  const pick = async () => {
    // системный выбор фото разрешения не требует (как в Composer): отказ раз и навсегда закрывал бы выбор
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (r.canceled || !r.assets[0]) return;
    setBusy(true);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      const uri = await saveWallpaper(r.assets[0]);
      const old = s.wallpaperUri;
      s.update({ wallpaper: 'custom', wallpaperUri: uri });
      if (old !== uri) removeWallpaperFile(old);
    })().catch((e: any) => {
      Alert.alert('Фон не сохранён', e?.message || 'Не удалось обработать фото');
    }).finally(() => {
      setBusy(false);
    });
  };

  const reset = () => {
    removeWallpaperFile(s.wallpaperUri);
    s.update({ wallpaper: 'none', wallpaperUri: '', messageFontScale: 1 });
  };

  const tiles = [
    { id: 'none', label: 'Без фона' },
    ...WALLPAPERS.map((w) => ({ id: w.id, label: w.label })),
    ...(s.wallpaperUri ? [{ id: 'custom', label: 'Своё фото' }] : []),
  ];
  const text = (color: string) => ({ color, fontSize: 16 * k, lineHeight: 22 * k });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Оформление" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* превью — простые View, а не MessageBubble: ему нужны сообщение, меню и данные чата */}
        <View style={[styles.preview, { backgroundColor: c.bg, borderColor: c.border }]}>
          <WallpaperFill id={s.wallpaper} uri={s.wallpaperUri} dark={dark} />
          <View style={[styles.bubble, styles.in, { backgroundColor: c.bubbleIn, borderColor: c.border }]}>
            <Text style={[styles.sender, { color: c.accent }]}>Анна</Text>
            <Text style={text(c.text)}>Привет! Как тебе новый фон?</Text>
            <Text style={[styles.time, { color: c.textMuted }]}>10:42</Text>
          </View>
          <View style={[styles.bubble, styles.out, { backgroundColor: c.bubbleOut }]}>
            <Text style={text(c.bubbleOutText)}>Отлично, и текст читается легко</Text>
            <View style={styles.meta}>
              <Text style={[styles.time, { color: c.bubbleOutText, opacity: 0.7, marginTop: 0 }]}>10:43</Text>
              <Ionicons name="checkmark-done" size={14} color={c.bubbleOutText} style={{ opacity: 0.7 }} />
            </View>
          </View>
        </View>

        <SectionLabel>Тема</SectionLabel>
        <Card>
          {THEMES.map((t) => (
            <Row
              key={t.key}
              icon={THEME_ICONS[t.key]}
              label={t.label}
              onPress={() => s.update({ theme: t.key })}
              right={t.key === s.theme ? <Ionicons name="checkmark" size={20} color={c.accent} /> : <View />}
            />
          ))}
        </Card>

        <SectionLabel>Размер текста сообщений</SectionLabel>
        <Card>
          <View
            style={styles.stepper}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Размер текста сообщений"
            accessibilityValue={{ text: `${Math.round(k * 100)}%` }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => setStep(step + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
          >
            <Pressable onPress={() => setStep(step - 1)} hitSlop={10} style={({ pressed }) => [styles.aa, pressed && { opacity: 0.6 }]}>
              <Text style={{ color: step === 0 ? c.textMuted : c.text, fontSize: 14, fontWeight: '700' }}>A</Text>
            </Pressable>
            {/* «ползунок» из точек: шагов мало, точное перетаскивание не нужно */}
            <View style={styles.track}>
              <View style={[styles.line, { backgroundColor: c.border }]} />
              {FONT_SCALES.map((v, i) => (
                <Pressable key={v} onPress={() => setStep(i)} hitSlop={8} style={styles.dotHit}>
                  <View
                    style={[
                      i === step ? styles.knob : styles.dot,
                      { backgroundColor: i <= step ? c.accent : c.surface2, borderColor: i === step ? c.surface : c.border },
                    ]}
                  />
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={() => setStep(step + 1)}
              hitSlop={10}
              style={({ pressed }) => [styles.aa, pressed && { opacity: 0.6 }]}
            >
              <Text style={{ color: step === FONT_SCALES.length - 1 ? c.textMuted : c.text, fontSize: 22, fontWeight: '700' }}>A</Text>
            </Pressable>
          </View>
          <Text style={{ color: c.textMuted, textAlign: 'center', marginBottom: 12, fontSize: 13 }}>{Math.round(k * 100)}%</Text>
        </Card>

        <SectionLabel>Фон чатов</SectionLabel>
        <View style={styles.grid}>
          {tiles.map((t, i) => {
            const on = s.wallpaper === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => s.update({ wallpaper: t.id })}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.label}
                style={({ pressed }) => [styles.tileWrap, i % 3 === 2 && { marginRight: 0 }, pressed && { opacity: 0.8 }]}
              >
                <View style={[styles.tile, { backgroundColor: c.bg, borderColor: on ? c.accent : c.border, borderWidth: on ? 2 : StyleSheet.hairlineWidth }]}>
                  <WallpaperFill id={t.id} uri={s.wallpaperUri} dark={dark} />
                  <View style={[styles.miniIn, { backgroundColor: c.bubbleIn }]} />
                  <View style={[styles.miniOut, { backgroundColor: c.bubbleOut }]} />
                  {on ? (
                    <View style={[styles.check, { backgroundColor: c.accentFill }]}>
                      <Ionicons name="checkmark" size={14} color={c.onAccent} />
                    </View>
                  ) : null}
                </View>
                <Text style={{ color: on ? c.text : c.textMuted, fontSize: 12.5, textAlign: 'center', marginTop: 6 }} numberOfLines={1}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={{ gap: 10, marginTop: 20 }}>
          <Button title="Выбрать из галереи" onPress={pick} loading={busy} />
          <Button title="Сбросить" kind="secondary" onPress={reset} disabled={busy || (s.wallpaper === 'none' && !s.wallpaperUri && k === 1)} />
        </View>
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 8 }}>«Сбросить» убирает фон и возвращает обычный размер текста. Тема не меняется.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  preview: { height: 240, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', justifyContent: 'center', paddingHorizontal: 12, gap: 10 },
  bubble: { maxWidth: '82%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  in: { alignSelf: 'flex-start', borderWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 6 },
  out: { alignSelf: 'flex-end', borderBottomRightRadius: 6 },
  sender: { fontSize: 14.5, fontWeight: '700', marginBottom: 2 },
  time: { fontSize: 11, alignSelf: 'flex-end', marginTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  aa: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  line: { position: 'absolute', left: 12, right: 12, height: 2, borderRadius: 1 },
  dotHit: { width: 24, height: 36, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: StyleSheet.hairlineWidth },
  knob: { width: 22, height: 22, borderRadius: 11, borderWidth: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tileWrap: { width: '31%', marginRight: '3.5%', marginBottom: 14 },
  tile: { aspectRatio: 0.72, borderRadius: 14, overflow: 'hidden', padding: 8, justifyContent: 'center', gap: 6 },
  miniIn: { width: '62%', height: 12, borderRadius: 6 },
  miniOut: { width: '52%', height: 12, borderRadius: 6, alignSelf: 'flex-end' },
  check: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
