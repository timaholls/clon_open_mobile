import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PickedFile } from '@/components/Composer';
import { PhotoEditor } from '@/components/PhotoEditor';
import type { IconName } from '@/components/ui';
import { useColors } from '@/lib/theme';

export type SendPreviewResult = { files: PickedFile[]; caption: string; asAlbum: boolean };

type Props = {
  /** выбранные фото/видео (до 10); null — окно закрыто */
  files: PickedFile[] | null;
  /** подпись по умолчанию — текст, уже набранный в поле ввода */
  caption?: string;
  /** выбрали «в исходном качестве» — переключатель сразу на HD */
  hd?: boolean;
  onClose: () => void;
  onSend: (r: SendPreviewResult) => void;
};

const MAX_SIDE = 2560; // «Сжать»: длинная сторона, как у Telegram для фото в высоком качестве
const isImage = (f: PickedFile) => f.mimeType.startsWith('image/');
// GIF через manipulator потерял бы анимацию — не правим и не сжимаем
const editable = (f: PickedFile) => isImage(f) && f.mimeType !== 'image/gif';
const asJpeg = (f: PickedFile, r: { uri: string; width: number; height: number }): PickedFile => ({
  ...f,
  ...r,
  mimeType: 'image/jpeg',
  name: `${f.name.replace(/\.[^.]+$/, '')}.jpg`, // сервер определяет тип вложения по расширению
});

/** Пережать фото в JPEG ≤ 2560 px. Не вышло — отправляем как есть: отправка важнее экономии. */
async function compress(f: PickedFile): Promise<PickedFile> {
  if (!editable(f)) return f;
  const ctx = ImageManipulator.manipulate(f.uri);
  try {
    const w = f.width ?? 0;
    const h = f.height ?? 0;
    if (Math.max(w, h) > MAX_SIDE) ctx.resize(w >= h ? { width: MAX_SIDE } : { height: MAX_SIDE });
    const ref = await ctx.renderAsync();
    const r = await ref.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
    ref.release();
    return asJpeg(f, r);
  } catch {
    return f;
  } finally {
    ctx.release();
  }
}

/**
 * Окно перед отправкой выбранных фото и видео (как в Telegram): листать, обрезать/повернуть фото,
 * убрать лишнее, «Сжать / HD», «Альбомом / По одному», подпись. Тело монтируется заново на каждое
 * открытие — состояние берётся из props без синхронизаций.
 */
export function SendPreview(p: Props) {
  return (
    <Modal visible={!!p.files?.length} animationType="slide" onRequestClose={p.onClose} statusBarTranslucent>
      {/* Modal на Android — отдельное окно: жестам редактора нужен свой корень, отступам — свой провайдер */}
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>{p.files?.length ? <Body {...p} files={p.files} /> : null}</GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

function Body(p: Props & { files: PickedFile[] }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const [items, setItems] = useState(p.files);
  const [index, setIndex] = useState(0);
  const [caption, setCaption] = useState(p.caption ?? '');
  const [hd, setHd] = useState(!!p.hd);
  const [album, setAlbum] = useState(true);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const pager = useRef<FlatList<PickedFile>>(null);

  const cur = items[Math.min(index, items.length - 1)];
  const go = (i: number) => {
    setIndex(i);
    pager.current?.scrollToIndex({ index: i, animated: true });
  };
  const remove = () => {
    if (items.length === 1) return p.onClose();
    const i = Math.min(index, items.length - 1);
    const next = Math.min(i, items.length - 2);
    setItems(items.filter((_, j) => j !== i));
    setIndex(next);
    // убрали последнюю страницу — смещение осталось бы за концом ленты, на пустом месте
    requestAnimationFrame(() => pager.current?.scrollToIndex({ index: next, animated: false }));
  };
  const send = async () => {
    if (busy) return;
    setBusy(true);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      // по одному: параллельное декодирование нескольких 12-Мп фото упирается в память телефона
      const out: PickedFile[] = [];
      for (const f of items) out.push(hd ? f : await compress(f));
      p.onSend({ files: out, caption: caption.trim(), asAlbum: album && out.length > 1 });
    })().finally(() => {
      setBusy(false);
    });
  };

  const hasPhoto = items.some(editable);
  const chip = (icon: IconName, label: string, onPress: () => void) => (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, { opacity: pressed ? 0.7 : 1 }]} accessibilityRole="switch">
      <Ionicons name={icon} size={16} color="#fff" />
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <FlatList
        ref={pager}
        data={items}
        extraData={items}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(f) => f.uri}
        getItemLayout={(_, i) => ({ length: W, offset: W * i, index: i })}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / W))}
        windowSize={3}
        style={StyleSheet.absoluteFill}
        renderItem={({ item }) => (
          <View style={{ width: W, height: H, paddingTop: insets.top + 56, paddingBottom: 180 }}>
            {isImage(item) ? <Image source={{ uri: item.uri }} style={{ flex: 1 }} contentFit="contain" /> : <VideoPage uri={item.uri} />}
          </View>
        )}
      />

      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={p.onClose} hitSlop={10} style={styles.round} accessibilityLabel="Закрыть">
          <Ionicons name="close" size={24} color="#fff" />
        </Pressable>
        <Text style={styles.counter}>{items.length > 1 ? `${Math.min(index, items.length - 1) + 1} из ${items.length}` : ''}</Text>
        {editable(cur) ? (
          <Pressable onPress={() => setEditing(Math.min(index, items.length - 1))} hitSlop={10} style={styles.round} accessibilityLabel="Обрезать и повернуть">
            <Ionicons name="crop-outline" size={22} color="#fff" />
          </Pressable>
        ) : null}
        <Pressable onPress={remove} hitSlop={10} style={styles.round} accessibilityLabel="Убрать из отправки">
          <Ionicons name="trash-outline" size={22} color="#fff" />
        </Pressable>
      </View>

      <KeyboardAvoidingView behavior="padding" style={styles.bottomWrap} pointerEvents="box-none">
        <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]}>
          {items.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs} keyboardShouldPersistTaps="handled">
              {items.map((f, i) => (
                <Pressable key={f.uri} onPress={() => go(i)} accessibilityLabel={`Файл ${i + 1}`}>
                  <View style={[styles.thumb, { borderColor: i === index ? c.accent : 'transparent' }]}>
                    <Image source={{ uri: f.uri }} style={styles.thumbImg} contentFit="cover" />
                    {/* кадр видео есть не везде (на iOS локальное видео expo-image не рисует) — значок всегда */}
                    {!isImage(f) ? <Ionicons name="videocam" size={16} color="#fff" style={styles.thumbIcon} /> : null}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <View style={styles.chips}>
            {hasPhoto ? chip(hd ? 'sparkles-outline' : 'image-outline', hd ? 'Оригинал (HD)' : 'Сжать', () => setHd(!hd)) : null}
            {items.length > 1 ? chip(album ? 'albums-outline' : 'copy-outline', album ? 'Альбомом' : 'По одному', () => setAlbum(!album)) : null}
          </View>
          <View style={styles.row}>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              placeholder="Подпись…"
              placeholderTextColor="#aaa"
              multiline
              maxLength={8000}
              style={styles.input}
            />
            <Pressable
              onPress={send}
              disabled={busy}
              style={({ pressed }) => [styles.send, { backgroundColor: c.accentFill, opacity: pressed ? 0.7 : 1 }]}
              accessibilityLabel="Отправить"
            >
              {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="send" size={18} color="#fff" />}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      {editing !== null && items[editing] ? (
        <PhotoEditor
          uri={items[editing].uri}
          onCancel={() => setEditing(null)}
          onDone={(r) => {
            const i = editing;
            setItems((list) => list.map((f, j) => (j === i && f.uri !== r.uri ? asJpeg(f, r) : f)));
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}

function VideoPage({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (pl) => {
    pl.loop = true;
  });
  return <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  counter: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  bottomWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 0, justifyContent: 'flex-end' },
  bottom: { backgroundColor: 'rgba(0,0,0,0.6)', paddingTop: 8, gap: 8 },
  thumbs: { gap: 6, paddingHorizontal: 10 },
  thumb: { width: 52, height: 52, borderRadius: 10, borderWidth: 2, overflow: 'hidden', backgroundColor: '#222' },
  thumbImg: { flex: 1 },
  thumbIcon: { position: 'absolute', left: 4, bottom: 3 },
  chips: { flexDirection: 'row', gap: 8, paddingHorizontal: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)' },
  chipText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 10 },
  input: { flex: 1, minHeight: 42, maxHeight: 120, borderRadius: 18, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 11, fontSize: 16, color: '#fff', backgroundColor: 'rgba(255,255,255,0.12)' },
  send: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
