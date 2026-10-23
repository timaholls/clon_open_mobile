import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SendPreview } from '@/components/SendPreview';
import { Avatar, Sheet } from '@/components/ui';
import { getCached, readCached, setCached } from '@/lib/cache';
import { fmtDuration } from '@/lib/format';
import { tap } from '@/lib/hooks';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';

// width/height из галереи — чтобы пузырь отправляемого фото сразу был нужной формы, а не квадратом
export type PickedFile = { uri: string; name: string; mimeType: string; width?: number; height?: number };
export type MentionMember = { id: number; name: string; username: string; avatar_url?: string; avatar_thumb_url?: string };

/** Для ChatView: панель эмодзи живёт под полем, а вставлять эмодзи нужно в него. */
export type ComposerHandle = { insert: (text: string) => void; focus: () => void; isFocused: () => boolean };

type Props = {
  ref?: Ref<ComposerHandle>;
  replyTo: Message | null;
  editing: Message | null;
  onCancelMode: () => void;
  onSendText: (text: string) => void;
  /** asAlbum — фото/видео одним альбомом (окно перед отправкой) */
  onSendFiles: (files: PickedFile[], caption: string, asAlbum?: boolean) => void;
  /** панель эмодзи/стикеров открыта — на кнопке клавиатура */
  panelOpen?: boolean;
  onTogglePanel?: () => void;
  onInputFocus?: () => void;
  onTyping: () => void;
  /** ключ черновика в кэше (draft_<chatId>) */
  draftKey?: string;
  /** растёт, когда черновик поменяли снаружи (очередь вернула текст отклонённого сообщения) */
  draftRev?: number;
  /** участники группы — подсказки @упоминаний (без них подсказок нет) */
  members?: MentionMember[];
};

// слово под курсором, начатое с @ (тот же набор символов, что ищет сервер)
const MENTION_AT_CURSOR = /(?:^|\s)@([A-Za-zА-Яа-яЁё0-9_.\-]{0,32})$/;

const MAX_RECORD_SEC = 300;
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

type MediaMode = 'compressed' | 'original' | 'camera';

export function Composer({ ref, ...p }: Props) {
  const c = useColors();
  // черновик чата: начатый текст переживает уход из чата и перезапуск (кэш, на диске).
  // Пока идёт правка сообщения, черновик не пишется — он и есть «текст до правки»
  const draft = () => (p.draftKey ? (getCached<string>(p.draftKey) ?? '') : '');
  const [text, setText] = useState(draft);
  // после перезапуска черновик только на диске (память пуста): без этого поле открывалось пустым,
  // и первая же буква затирала сохранённое
  useEffect(() => {
    if (p.draftKey) readCached<string>(p.draftKey).then((v) => v && setText((t) => t || v));
  }, [p.draftKey]);
  const changeText = (t: string) => {
    setText(t);
    if (p.draftKey && !p.editing) setCached(p.draftKey, t);
    if (t) p.onTyping();
  };
  const [attachMenu, setAttachMenu] = useState(false);
  /** выбранные фото/видео — в окне перед отправкой; hd — выбраны «в исходном качестве» */
  const [preview, setPreview] = useState<{ files: PickedFile[]; hd: boolean } | null>(null);
  const [recording, setRecording] = useState(false);
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const rec = useAudioRecorderState(recorder, 120);
  // последние уровни громкости для волны (metering — дБ, примерно −60…0)
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (!recording) return setLevels([]);
    const db = rec.metering ?? -60;
    const l = Math.max(0, Math.min(1, (db + 60) / 60));
    setLevels((p) => [...p.slice(-23), l]);
  }, [rec.durationMillis, recording]);
  const holdRef = useRef(false);
  const [holding, setHolding] = useState(false);
  const inputRef = useRef<TextInput>(null);
  // null — поле ещё не трогали: курсор в конце (черновик, эмодзи из панели — дописываются в конец)
  const [cursorAt, setCursor] = useState<number | null>(null);
  const cursor = Math.min(cursorAt ?? text.length, text.length);
  // подсказки упоминаний: курсор стоит в слове «@…»
  const mention = p.members?.length ? MENTION_AT_CURSOR.exec(text.slice(0, cursor)) : null;
  const q = mention?.[1].toLowerCase() ?? '';
  const suggestions = mention
    ? p.members!.filter(
        (u) => u.username && (u.username.toLowerCase().startsWith(q) || u.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))),
      ).slice(0, 5)
    : [];
  useImperativeHandle(ref, () => ({
    // эмодзи из панели — в место курсора (поле в это время без фокуса, курсор помним сами)
    insert: (e: string) => {
      changeText(text.slice(0, cursor) + e + text.slice(cursor));
      setCursor(cursor + e.length);
    },
    focus: () => inputRef.current?.focus(),
    isFocused: () => !!inputRef.current?.isFocused(),
  }));
  const insertMention = (u: MentionMember) => {
    const start = cursor - q.length - 1; // позиция «@»
    const ins = `@${u.username} `;
    changeText(text.slice(0, start) + ins + text.slice(cursor));
    const pos = start + ins.length;
    setCursor(pos);
    // после подмены value курсор на части платформ уезжает в конец — ставим его за вставкой
    setTimeout(() => inputRef.current?.setSelection(pos, pos), 0);
  };
  // «Отправить» и микрофон — на одном месте: второй быстрый тап после отправки не должен начать запись
  const lastSendAt = useRef(0);
  const recBusy = useRef(false);
  const justSent = () => Date.now() - lastSendAt.current < 500;

  // правка закончилась (сохранили, отменили, перешли к ответу) — в поле снова черновик,
  // а не текст правленного сообщения (иначе он ушёл бы ответом ещё раз)
  const wasEditing = useRef(false);
  useEffect(() => {
    if (p.editing) {
      setText(p.editing.content);
      inputRef.current?.focus();
    } else if (wasEditing.current) setText(draft());
    wasEditing.current = !!p.editing;
  }, [p.editing?.id]);
  // во время правки вернётся по её окончании — эффектом выше
  useEffect(() => {
    if (p.draftRev && !p.editing) setText(draft());
  }, [p.draftRev]);
  useEffect(() => {
    if (p.replyTo) inputRef.current?.focus();
  }, [p.replyTo?.id]);

  const send = () => {
    const t = text.trim();
    if (!t || justSent()) return;
    lastSendAt.current = Date.now();
    p.onSendText(t);
    if (p.editing) return; // черновик не трогаем — вернётся в поле, когда правка закроется
    setText('');
    if (p.draftKey) setCached(p.draftKey, '');
  };

  const pickMedia = async (mode: MediaMode) => {
    const camera = mode === 'camera';
    // Разрешение — только камере. Системный выбор фото (PHPicker на iOS, Photo Picker / GET_CONTENT
    // на Android) отдаёт лишь выбранное и доступа к медиатеке не требует; запрос его мешал: один
    // отказ на iOS — и «Нет доступа» навсегда
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return Alert.alert('Нет доступа', 'Разрешите доступ к камере в настройках.');
    const original = mode === 'original';
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images', 'videos'],
      // фото — без потерь: сжимает окно перед отправкой («Сжать / HD»)
      quality: 1,
      allowsMultipleSelection: !camera,
      selectionLimit: 10,
      videoMaxDuration: 300,
      // iOS: фото в совместимом виде (JPEG), а не HEIC — HEIC сервер не считает картинкой (attachment_utils)
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      ...(original
        ? {
            // iOS: видео без перекодирования
            videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
            videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
          }
        : { videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium }),
    };
    const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled) return;
    // не сразу в чат, а в окно перед отправкой: альбом, подпись, обрезка, качество
    const files = r.assets.map((a, i) => {
      const isVideo = a.type === 'video';
      const mimeType = a.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg');
      // сервер определяет тип вложения по расширению имени, а на iOS имя бывает IMG_1234.HEIC
      // при уже перекодированном в JPEG файле — расширение берём из MIME
      const ext = MIME_EXT[mimeType] || (isVideo ? 'mp4' : 'jpg');
      const base = (a.fileName || `${isVideo ? 'video' : 'photo'}_${Date.now()}_${i}`).replace(/\.[^.]+$/, '');
      return { uri: a.uri, name: `${base}.${ext}`, mimeType, width: a.width || undefined, height: a.height || undefined };
    });
    // iOS отвечает, пока выбор (особенно камера) ещё закрывается, а окно поверх закрывающегося не показывается
    setTimeout(() => setPreview({ files, hd: original }), Platform.OS === 'ios' ? 400 : 0);
  };

  const pickFile = async () => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    sendFiles(r.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType || 'application/octet-stream' })));
  };

  // В мессенджере одно вложение на сообщение: подпись уходит с первым файлом.
  const sendFiles = (files: PickedFile[]) => {
    p.onSendFiles(files, text.trim());
    setText('');
    if (p.draftKey) setCached(p.draftKey, '');
  };

  const startRecording = async () => {
    // двойной тап: второй prepareToRecordAsync на Android бросает исключение
    if (recBusy.current || justSent()) return;
    recBusy.current = true;
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) return Alert.alert('Нет доступа к микрофону', 'Разрешите запись звука в настройках телефона.');
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      tap();
    } catch {
      setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    } finally {
      recBusy.current = false;
    }
  };

  const stopRecording = async (submit: boolean) => {
    if (submit) lastSendAt.current = Date.now();
    setRecording(false);
    const sec = rec.durationMillis / 1000;
    try {
      await recorder.stop();
    } catch {}
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    if (!submit || !recorder.uri) return;
    if (sec < 1) return Alert.alert('Слишком коротко', 'Удерживайте запись хотя бы секунду.');
    p.onSendFiles([{ uri: recorder.uri, name: `voice_${Date.now()}.m4a`, mimeType: 'audio/mp4' }], '');
  };

  useEffect(() => {
    if (recording && rec.durationMillis / 1000 >= MAX_RECORD_SEC) stopRecording(true);
  }, [rec.durationMillis]);

  const modeMsg = p.editing || p.replyTo;

  return (
    <View style={[styles.wrap, { backgroundColor: c.surface, borderTopColor: c.border, paddingBottom: 8 }]}>
      {modeMsg ? (
        <View style={[styles.mode, { borderLeftColor: c.accent }]}>
          <Ionicons name={p.editing ? 'create-outline' : 'arrow-undo-outline'} size={18} color={c.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.accent, fontWeight: '700', fontSize: 13 }}>{p.editing ? 'Редактирование' : modeMsg.sender_name}</Text>
            <Text style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={1}>
              {modeMsg.content || (modeMsg.is_sticker ? 'Стикер' : modeMsg.attachment?.name || 'Вложение')}
            </Text>
          </View>
          <Pressable
            onPress={p.onCancelMode} // текст правки уберёт эффект окончания правки
            hitSlop={10}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            accessibilityLabel="Отменить"
          >
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Pressable>
        </View>
      ) : null}

      {suggestions.length ? (
        <View style={[styles.mentions, { borderColor: c.border }]}>
          {suggestions.map((u) => (
            <Pressable
              key={u.id}
              onPress={() => insertMention(u)}
              style={({ pressed }) => [styles.mentionRow, { opacity: pressed ? 0.6 : 1 }]}
              accessibilityLabel={`Упомянуть ${u.name}`}
            >
              <Avatar size={30} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.name[0]} seed={u.id} />
              <Text style={{ color: c.text, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                {u.name}
              </Text>
              <Text style={{ color: c.textMuted, flexShrink: 1 }} numberOfLines={1}>
                @{u.username}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* одна строка и одна правая кнопка в обоих режимах: при записи удержанием кнопка не
          пересоздаётся, и отпускание пальца (onPressOut) доходит до неё же */}
      <View style={styles.row}>
        {recording ? (
          <>
            <Pressable onPress={() => stopRecording(false)} style={({ pressed }) => [styles.side, { backgroundColor: c.surface2, opacity: pressed ? 0.7 : 1 }]} accessibilityLabel="Отменить запись">
              <Ionicons name="trash-outline" size={20} color={c.danger} />
            </Pressable>
            <View style={[styles.recBox, { backgroundColor: c.surface2 }]}>
              <View style={[styles.recDot, { backgroundColor: c.danger }]} />
              <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{fmtDuration(rec.durationMillis / 1000)}</Text>
              {/* живая волна громкости — видно, что микрофон слышит */}
              <View style={styles.wave}>
                {levels.map((l, i) => (
                  <View key={i} style={[styles.waveBar, { height: 4 + l * 22, backgroundColor: c.accent }]} />
                ))}
              </View>
              {holding ? <Text style={{ color: c.textMuted, fontSize: 12 }}>отпустите — отправить</Text> : null}
            </View>
          </>
        ) : (
          <>
            {!p.editing ? (
              <Pressable onPress={() => setAttachMenu(true)} style={({ pressed }) => [styles.side, { backgroundColor: c.surface2, opacity: pressed ? 0.7 : 1 }]} accessibilityLabel="Прикрепить">
                <Ionicons name="add" size={24} color={c.text} />
              </Pressable>
            ) : null}
            <View style={[styles.inputBox, { backgroundColor: c.surface2 }]}>
              <TextInput
                ref={inputRef}
                value={text}
                onChangeText={changeText}
                onSelectionChange={(e) => setCursor(e.nativeEvent.selection.end)}
                onFocus={p.onInputFocus}
                placeholder="Сообщение…"
                placeholderTextColor={c.textMuted}
                multiline
                maxLength={8000}
                style={[styles.input, { color: c.text }]}
              />
              {p.onTogglePanel ? (
                <Pressable
                  onPress={p.onTogglePanel}
                  hitSlop={6}
                  style={({ pressed }) => [styles.emojiBtn, { opacity: pressed ? 0.6 : 1 }]}
                  accessibilityLabel={p.panelOpen ? 'Клавиатура' : 'Эмодзи и стикеры'}
                >
                  <Ionicons name={p.panelOpen ? 'keypad-outline' : 'happy-outline'} size={24} color={c.textMuted} />
                </Pressable>
              ) : null}
            </View>
          </>
        )}
        {!recording && (text.trim() || p.editing) ? (
          <Pressable onPress={send} style={({ pressed }) => [styles.side, { backgroundColor: c.accentFill, opacity: pressed ? 0.7 : 1 }]} accessibilityLabel={p.editing ? 'Сохранить' : 'Отправить'}>
            <Ionicons name={p.editing ? 'checkmark' : 'send'} size={18} color="#fff" />
          </Pressable>
        ) : (
          // нажатие — запись / отправка записанного; удержание — запись, пока держите палец
          <Pressable
            key="voice"
            onPress={() => (recording ? stopRecording(true) : startRecording())}
            onLongPress={() => {
              if (recording) return;
              holdRef.current = true;
              setHolding(true);
              startRecording();
            }}
            delayLongPress={250}
            onPressOut={() => {
              if (!holdRef.current) return;
              holdRef.current = false;
              setHolding(false);
              stopRecording(true);
            }}
            style={({ pressed }) => [styles.side, { backgroundColor: c.accentFill, opacity: pressed ? 0.7 : 1 }]}
            accessibilityLabel={recording ? 'Отправить голосовое' : 'Записать голосовое (удерживайте)'}
          >
            <Ionicons name={recording ? 'send' : 'mic'} size={recording ? 18 : 20} color="#fff" />
          </Pressable>
        )}
      </View>

      <Sheet
        visible={attachMenu}
        onClose={() => setAttachMenu(false)}
        title="Отправить"
        actions={[
          { label: 'Фото или видео', icon: 'images-outline', onPress: () => pickMedia('compressed') },
          { label: 'Фото или видео в исходном качестве', icon: 'image-outline', onPress: () => pickMedia('original') },
          { label: 'Камера', icon: 'camera-outline', onPress: () => pickMedia('camera') },
          { label: 'Файл', icon: 'document-outline', onPress: pickFile },
        ]}
      />
      <SendPreview
        files={preview?.files ?? null}
        hd={preview?.hd}
        caption={text}
        onClose={() => setPreview(null)}
        onSend={({ files, caption, asAlbum }) => {
          // подпись ушла с файлами — поле и черновик пустые; закрыли окно — набранное остаётся
          setPreview(null);
          p.onSendFiles(files, caption, asAlbum);
          setText('');
          if (p.draftKey) setCached(p.draftKey, '');
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  side: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', borderRadius: 18 },
  input: { flex: 1, minHeight: 42, maxHeight: 140, paddingLeft: 14, paddingRight: 4, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  emojiBtn: { width: 38, height: 42, alignItems: 'center', justifyContent: 'center' },
  mode: { flexDirection: 'row', alignItems: 'center', gap: 10, borderLeftWidth: 3, paddingLeft: 10, marginBottom: 8, marginHorizontal: 4 },
  recBox: { flex: 1, height: 42, borderRadius: 18, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  recDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  wave: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2, marginHorizontal: 10, height: 28, overflow: 'hidden' },
  waveBar: { width: 3, borderRadius: 2 },
  mentions: { borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 8, paddingBottom: 4 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 4 },
});
