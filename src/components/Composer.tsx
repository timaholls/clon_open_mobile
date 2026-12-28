import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { Alert, BackHandler, Keyboard, Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withSpring, ZoomIn, ZoomOut } from 'react-native-reanimated';
import { EmojiText } from '@/components/Emoji';
import { Press, RowPress } from '@/components/Press';
import { SendPreview } from '@/components/SendPreview';
import { Avatar } from '@/components/ui';
import { startVoice, VoiceRecorder, type Voice } from '@/components/VoiceRecorder';
import { getCached, readCached, setCached } from '@/lib/cache';
import { success, tap } from '@/lib/haptics';
import { fieldFont } from '@/lib/emojiFont';
import { motion, useColors } from '@/lib/theme';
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
  /** «Чек-лист» в меню «Прикрепить» — только в группе, где его можно создать */
  onChecklist?: () => void;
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

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

type MediaMode = 'compressed' | 'original' | 'camera';
type AttachKey = MediaMode | 'file' | 'checklist';
// цвета плиток — как в макете: фото фиолетовым, HD и файл синим, камера зелёным
const ATTACH: { key: AttachKey; label: string; icon: ComponentProps<typeof Ionicons>['name']; color: string }[] = [
  { key: 'compressed', label: 'Фото или видео', icon: 'images-outline', color: '#a855f7' },
  { key: 'original', label: 'Фото или видео в исходном качестве', icon: 'images-outline', color: '#3b82f6' },
  { key: 'camera', label: 'Камера', icon: 'camera-outline', color: '#22c55e' },
  { key: 'file', label: 'Файл', icon: 'document-outline', color: '#3b82f6' },
  { key: 'checklist', label: 'Чек-лист', icon: 'checkbox-outline', color: '#22c55e' },
];

/** «+» поворачивается в «×», а не подменяется. */
function Turn({ on, children }: { on: boolean; children: ReactNode }) {
  const r = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    r.set(withSpring(on ? 1 : 0, motion.pop));
  }, [on, r]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${r.get() * 45}deg` }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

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
  /** идёт запись голосового; сам рекордер живёт в VoiceRecorder — только пока пишем */
  const [voice, setVoice] = useState<Voice | null>(null);
  const recording = !!voice;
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

  useEffect(() => {
    if (!attachMenu) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAttachMenu(false);
      return true;
    });
    return () => sub.remove();
  }, [attachMenu]);

  const pickMedia = async (mode: MediaMode) => {
    const camera = mode === 'camera';
    // Разрешение — только камере. Системный выбор фото (PHPicker на iOS, Photo Picker / GET_CONTENT
    // на Android) отдаёт лишь выбранное и доступа к медиатеке не требует; запрос его мешал: один
    // отказ на iOS — и «Нет доступа» навсегда
    if (camera) {
      // запрос разрешения — сразу по нажатию; отказали навсегда — система больше не спросит, ведём в настройки
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted)
        return Alert.alert(
          'Нет доступа к камере',
          perm.canAskAgain ? 'Без разрешения снимать из приложения нельзя.' : 'Разрешите доступ к камере в настройках телефона.',
          perm.canAskAgain ? undefined : [{ text: 'Отмена', style: 'cancel' }, { text: 'Открыть настройки', onPress: () => Linking.openSettings() }],
        );
    }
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

  // сбой системного выбора не должен выглядеть как «нажал — ничего не произошло»
  const pickFailed = (e: any) => Alert.alert('Не удалось открыть', e?.message || 'Попробуйте ещё раз');
  const attach = (key: AttachKey) => {
    setAttachMenu(false);
    if (key === 'checklist') return p.onChecklist?.();
    (key === 'file' ? pickFile() : pickMedia(key)).catch(pickFailed);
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

  // палец могли отпустить раньше, чем микрофон включился, — тогда запись не начинаем вовсе
  const released = useRef(false);
  const startRecording = async () => {
    // двойной тап: второй prepareToRecordAsync на Android бросает исключение
    if (recBusy.current || justSent()) return;
    recBusy.current = true;
    released.current = false;
    const v = await startVoice();
    recBusy.current = false;
    if (!v) return;
    if (released.current) {
      v.stop();
      return;
    }
    tap();
    setVoice(v);
  };

  const stopRecording = async (submit: boolean) => {
    released.current = true;
    if (!voice) return;
    if (submit) lastSendAt.current = Date.now();
    setVoice(null);
    const r = await voice.stop();
    if (!submit || !r) return;
    if (r.sec < 1) return Alert.alert('Слишком коротко', 'Удерживайте запись хотя бы секунду.');
    success();
    p.onSendFiles([{ uri: r.uri, name: `voice_${Date.now()}.m4a`, mimeType: 'audio/mp4' }], '');
  };

  const modeMsg = p.editing || p.replyTo;
  const typed = !recording && (!!text.trim() || !!p.editing);
  const face = typed ? (p.editing ? 'checkmark' : 'send') : recording ? 'send' : 'mic';

  return (
    <View style={[styles.wrap, { backgroundColor: c.surface, borderTopColor: c.border, paddingBottom: 8 }]}>
      {modeMsg ? (
        <Animated.View key={p.editing ? 'edit' : 'reply'} entering={FadeInDown.duration(170)} exiting={FadeOutDown.duration(110)} style={[styles.mode, { borderLeftColor: c.accent }]}>
          <Ionicons name={p.editing ? 'create-outline' : 'arrow-undo-outline'} size={18} color={c.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.accent, fontWeight: '700', fontSize: 13 }}>{p.editing ? 'Редактирование' : modeMsg.sender_name}</Text>
            <EmojiText
              style={{ color: c.textMuted, fontSize: 13 }}
              numberOfLines={1}
              text={modeMsg.content.slice(0, 120) || (modeMsg.is_sticker ? 'Стикер' : modeMsg.attachment?.name || 'Вложение')}
            />
          </View>
          <Press
            onPress={p.onCancelMode} // текст правки уберёт эффект окончания правки
            hitSlop={10}
            accessibilityLabel="Отменить"
          >
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Press>
        </Animated.View>
      ) : null}

      {suggestions.length ? (
        <Animated.View entering={FadeInDown.duration(170)} exiting={FadeOutDown.duration(110)} style={[styles.mentions, { borderColor: c.border }]}>
          {suggestions.map((u) => (
            <RowPress
              key={u.id}
              onPress={() => insertMention(u)}
              style={styles.mentionRow}
              accessibilityLabel={`Упомянуть ${u.name}`}
            >
              <Avatar size={30} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.name[0]} seed={u.id} />
              <Text style={{ color: c.text, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                {u.name}
              </Text>
              <Text style={{ color: c.textMuted, flexShrink: 1 }} numberOfLines={1}>
                @{u.username}
              </Text>
            </RowPress>
          ))}
        </Animated.View>
      ) : null}

      {attachMenu ? (
        // Панель в самом экране, а не отдельное окно (Modal): выбор фото и запрос разрешения
        // запускаются сразу — пока окно гасло, Android их терял, и люди жали по нескольку раз
        <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOutDown.duration(120)} style={[styles.attach, { backgroundColor: c.surface, borderColor: c.border }]}>
          <View style={styles.attachHead}>
            <Text style={[styles.attachTitle, { color: c.text }]}>Прикрепить</Text>
            <Press onPress={() => setAttachMenu(false)} hitSlop={8} style={[styles.attachClose, { backgroundColor: c.surface2 }]} accessibilityLabel="Закрыть">
              <Ionicons name="close" size={20} color={c.text} />
            </Press>
          </View>
          <View style={styles.attachGrid}>
            {ATTACH.filter((a) => a.key !== 'checklist' || p.onChecklist).map((a) => (
              <Press
                key={a.key}
                onPress={() => attach(a.key)}
                style={[styles.attachTile, { backgroundColor: c.surface2, borderColor: c.border }]}
                accessibilityLabel={a.label}
              >
                {a.key === 'original' ? (
                  <View style={[styles.hd, { borderColor: a.color }]}>
                    <Text style={[styles.hdText, { color: a.color }]}>HD</Text>
                  </View>
                ) : (
                  <Ionicons name={a.icon} size={34} color={a.color} />
                )}
                <Text style={[styles.attachLabel, { color: c.text }]}>{a.label}</Text>
              </Press>
            ))}
          </View>
        </Animated.View>
      ) : null}

      {/* одна строка и одна правая кнопка в обоих режимах: при записи удержанием кнопка не
          пересоздаётся, и отпускание пальца (onPressOut) доходит до неё же */}
      <View style={styles.row}>
        {recording ? (
          <>
            <Press onPress={() => stopRecording(false)} style={[styles.side, { backgroundColor: c.surface2 }]} accessibilityLabel="Отменить запись">
              <Ionicons name="trash-outline" size={20} color={c.danger} />
            </Press>
            <VoiceRecorder voice={voice!} holding={holding} onLimit={() => stopRecording(true)} />
          </>
        ) : (
          <>
            {!p.editing ? (
              <Press
                onPress={() => {
                  Keyboard.dismiss(); // панель встаёт над полем — клавиатура закрыла бы её
                  setAttachMenu((v) => !v);
                }}
                style={[styles.side, { backgroundColor: attachMenu ? c.accentFill : c.surface2 }]}
                accessibilityLabel={attachMenu ? 'Закрыть «Прикрепить»' : 'Прикрепить'}
              >
                <Turn on={attachMenu}>
                  <Ionicons name="add" size={28} color={attachMenu ? '#fff' : c.text} />
                </Turn>
              </Press>
            ) : null}
            <View style={[styles.inputBox, { backgroundColor: c.surface2 }]}>
              <TextInput
                ref={inputRef}
                value={text}
                onChangeText={changeText}
                onSelectionChange={(e) => setCursor(e.nativeEvent.selection.end)}
                onFocus={() => {
                  setAttachMenu(false);
                  p.onInputFocus?.();
                }}
                placeholder="Сообщение…"
                placeholderTextColor={c.textMuted}
                multiline
                maxLength={8000}
                style={[styles.input, { color: c.text }, fieldFont(text)]}
              />
              {p.onTogglePanel ? (
                <Press
                  onPress={p.onTogglePanel}
                  hitSlop={6}
                  style={styles.emojiBtn}
                  accessibilityLabel={p.panelOpen ? 'Клавиатура' : 'Эмодзи и стикеры'}
                >
                  <Animated.View key={p.panelOpen ? 'k' : 'e'} entering={ZoomIn.duration(140)}>
                    <Ionicons name={p.panelOpen ? 'keypad-outline' : 'happy-outline'} size={24} color={c.textMuted} />
                  </Animated.View>
                </Press>
              ) : null}
            </View>
          </>
        )}
        {/* «Отправить», «сохранить», микрофон — одна кнопка: значок сменяется пружиной, а сама она не
            пересоздаётся — и удержание записи, и отпускание пальца (onPressOut) доходят до неё же.
            Есть текст — отправка; нет — нажатие начинает запись, удержание — запись, пока держите */}
        <Press
          haptic="none"
          scaleTo={recording ? 1.12 : 0.86}
          onPress={() => (typed ? send() : recording ? stopRecording(true) : startRecording())}
          onLongPress={() => {
            if (recording || typed) return;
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
          style={[styles.side, { backgroundColor: c.accentFill }]}
          accessibilityRole="button"
          accessibilityLabel={typed ? (p.editing ? 'Сохранить' : 'Отправить') : recording ? 'Отправить голосовое' : 'Записать голосовое (удерживайте)'}
        >
          <Animated.View key={face} entering={ZoomIn.springify().damping(14).stiffness(320)} exiting={ZoomOut.duration(90)} style={styles.sideIcon}>
            <Ionicons name={face} size={face === 'mic' ? 22 : face === 'send' ? 18 : 22} color="#fff" />
          </Animated.View>
        </Press>
      </View>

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
  attach: { borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 10 },
  attachHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  attachTitle: { fontSize: 22, fontWeight: '700' },
  attachClose: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  attachGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // три в ряд: 3 × 31% + 2 зазора по 8 влезают и в экран шириной 320
  attachTile: { width: '31%', minHeight: 112, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 10 },
  attachLabel: { fontSize: 14, textAlign: 'center', lineHeight: 18 },
  hd: { borderWidth: 2.5, borderRadius: 7, paddingHorizontal: 5, paddingVertical: 1 },
  hdText: { fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  // кнопки по бокам — круглые, поле — пилюля (как в Telegram)
  sideIcon: { position: 'absolute' },
  side: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', borderRadius: 22 },
  input: { flex: 1, minHeight: 44, maxHeight: 140, paddingLeft: 14, paddingRight: 4, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  emojiBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  mode: { flexDirection: 'row', alignItems: 'center', gap: 10, borderLeftWidth: 3, paddingLeft: 10, marginBottom: 8, marginHorizontal: 4 },
  mentions: { borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 8, paddingBottom: 4 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 4 },
});
