import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '@/components/ui';
import { fmtDuration } from '@/lib/format';
import { useSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';

export type PickedFile = { uri: string; name: string; mimeType: string };

type Props = {
  replyTo: Message | null;
  editing: Message | null;
  onCancelMode: () => void;
  onSendText: (text: string) => void;
  onSendFiles: (files: PickedFile[], caption: string) => void;
  onTyping: () => void;
};

const MAX_RECORD_SEC = 300;
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

export function Composer(p: Props) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { vibration } = useSettings();
  const [text, setText] = useState('');
  const [attachMenu, setAttachMenu] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const rec = useAudioRecorderState(recorder, 250);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (p.editing) {
      setText(p.editing.content);
      inputRef.current?.focus();
    }
  }, [p.editing?.id]);
  useEffect(() => {
    if (p.replyTo) inputRef.current?.focus();
  }, [p.replyTo?.id]);

  const send = () => {
    const t = text.trim();
    if (!t) return;
    p.onSendText(t);
    setText('');
  };

  const pickMedia = async (camera: boolean) => {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Нет доступа', camera ? 'Разрешите доступ к камере в настройках.' : 'Разрешите доступ к фото в настройках.');
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 0.85, allowsMultipleSelection: !camera, selectionLimit: 10 };
    const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled) return;
    sendFiles(
      r.assets.map((a, i) => {
        const isVideo = a.type === 'video';
        const mimeType = a.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg');
        // сервер определяет тип вложения по расширению имени, а на iOS имя бывает IMG_1234.HEIC
        // при уже перекодированном в JPEG файле — расширение берём из MIME
        const ext = MIME_EXT[mimeType] || (isVideo ? 'mp4' : 'jpg');
        const base = (a.fileName || `${isVideo ? 'video' : 'photo'}_${Date.now()}_${i}`).replace(/\.[^.]+$/, '');
        return { uri: a.uri, name: `${base}.${ext}`, mimeType };
      }),
    );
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
  };

  const startRecording = async () => {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) return Alert.alert('Нет доступа к микрофону', 'Разрешите запись звука в настройках телефона.');
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setRecording(true);
    if (vibration) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const stopRecording = async (submit: boolean) => {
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
    <View style={[styles.wrap, { backgroundColor: c.surface, borderTopColor: c.border, paddingBottom: Math.max(insets.bottom, 8) }]}>
      {modeMsg ? (
        <View style={[styles.mode, { borderLeftColor: c.accent }]}>
          <Ionicons name={p.editing ? 'create-outline' : 'arrow-undo-outline'} size={18} color={c.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.accent, fontWeight: '700', fontSize: 13 }}>{p.editing ? 'Редактирование' : modeMsg.sender_name}</Text>
            <Text style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={1}>
              {modeMsg.content || modeMsg.attachment?.name || 'Вложение'}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              if (p.editing) setText('');
              p.onCancelMode();
            }}
            hitSlop={10}
            accessibilityLabel="Отменить"
          >
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Pressable>
        </View>
      ) : null}

      {recording ? (
        <View style={styles.row}>
          <Pressable onPress={() => stopRecording(false)} style={[styles.side, { backgroundColor: c.surface2 }]} accessibilityLabel="Отменить запись">
            <Ionicons name="trash-outline" size={20} color={c.danger} />
          </Pressable>
          <View style={[styles.recBox, { backgroundColor: c.surface2 }]}>
            <View style={[styles.recDot, { backgroundColor: c.danger }]} />
            <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{fmtDuration(rec.durationMillis / 1000)}</Text>
            <Text style={{ color: c.textMuted, marginLeft: 8 }}>Идёт запись…</Text>
          </View>
          <Pressable onPress={() => stopRecording(true)} style={[styles.side, { backgroundColor: c.accentFill }]} accessibilityLabel="Отправить голосовое">
            <Ionicons name="send" size={18} color="#fff" />
          </Pressable>
        </View>
      ) : (
        <View style={styles.row}>
          {!p.editing ? (
            <Pressable onPress={() => setAttachMenu(true)} style={[styles.side, { backgroundColor: c.surface2 }]} accessibilityLabel="Прикрепить">
              <Ionicons name="add" size={24} color={c.text} />
            </Pressable>
          ) : null}
          <TextInput
            ref={inputRef}
            value={text}
            onChangeText={(t) => {
              setText(t);
              if (t) p.onTyping();
            }}
            placeholder="Сообщение…"
            placeholderTextColor={c.textMuted}
            multiline
            maxLength={8000}
            style={[styles.input, { backgroundColor: c.surface2, color: c.text }]}
          />
          {text.trim() || p.editing ? (
            <Pressable onPress={send} style={[styles.side, { backgroundColor: c.accentFill }]} accessibilityLabel={p.editing ? 'Сохранить' : 'Отправить'}>
              <Ionicons name={p.editing ? 'checkmark' : 'send'} size={18} color="#fff" />
            </Pressable>
          ) : (
            <Pressable onPress={startRecording} style={[styles.side, { backgroundColor: c.accentFill }]} accessibilityLabel="Записать голосовое">
              <Ionicons name="mic" size={20} color="#fff" />
            </Pressable>
          )}
        </View>
      )}

      <Sheet
        visible={attachMenu}
        onClose={() => setAttachMenu(false)}
        title="Отправить"
        actions={[
          { label: 'Фото или видео', icon: 'images-outline', onPress: () => pickMedia(false) },
          { label: 'Камера', icon: 'camera-outline', onPress: () => pickMedia(true) },
          { label: 'Файл', icon: 'document-outline', onPress: pickFile },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  side: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 42, maxHeight: 140, borderRadius: 18, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  mode: { flexDirection: 'row', alignItems: 'center', gap: 10, borderLeftWidth: 3, paddingLeft: 10, marginBottom: 8, marginHorizontal: 4 },
  recBox: { flex: 1, height: 42, borderRadius: 18, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  recDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
});
