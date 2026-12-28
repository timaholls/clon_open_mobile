import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Alert, FlatList, Linking, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { FadeInDown, FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { EmojiInline } from '@/components/Emoji';
import { Press } from '@/components/Press';
import { Avatar, Empty, Loading, ScreenHeader } from '@/components/ui';
import { decideGuest, sendCallMessage, setCallChatOpen, useCallRoom, type CallMessage } from '@/lib/callRoom';
import { timeOf } from '@/lib/format';
import { success } from '@/lib/haptics';
import { fieldFont } from '@/lib/emojiFont';
import { useColors } from '@/lib/theme';

const URL_RE = /(https?:\/\/[^\s]+)/g;

/** Чат группового звонка: видят все в звонке, переписка сохраняется. */
export function CallChat({ visible, myId, onClose }: { visible: boolean; myId: number; onClose: () => void }) {
  const c = useColors();
  const { messages, loaded } = useCallRoom();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCallChatOpen(visible);
    return () => setCallChatOpen(false);
  }, [visible]);
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    sendCallMessage(t)
      .then(() => setText(''))
      .catch((e: any) => Alert.alert('Не отправлено', e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal onRequestClose={onClose}>
      {/* окно Modal — отдельное: отступы считаются заново */}
      <SafeAreaProvider>
          <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
            <ScreenHeader title="Чат звонка" onBack={onClose} />
            <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
              {!messages.length ? (
                loaded ? (
                  <Empty icon="chatbubbles-outline" title="Сообщений пока нет" text="Напишите первым — увидят все в звонке, переписка сохранится." />
                ) : (
                  <Loading />
                )
              ) : (
                <FlatList
                  inverted
                  data={[...messages].reverse()}
                  keyExtractor={(m) => String(m.id)}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ padding: 12, gap: 6 }}
                  renderItem={({ item }) => <Line m={item} own={item.author.id === myId} />}
                />
              )}
              <View style={[styles.bar, { backgroundColor: c.surface, borderTopColor: c.border }]}>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  placeholder="Сообщение всем в звонке"
                  placeholderTextColor={c.textMuted}
                  multiline
                  maxLength={2000}
                  style={[styles.input, { backgroundColor: c.surface2, color: c.text }, fieldFont(text)]}
                />
                <Press onPress={send} disabled={!text.trim() || busy} accessibilityLabel="Отправить" style={[styles.send, { backgroundColor: c.accentFill, opacity: text.trim() && !busy ? 1 : 0.4 }]}>
                  <Ionicons name="send" size={18} color="#fff" />
                </Press>
              </View>
            </KeyboardAvoidingView>
          </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

function Line({ m, own }: { m: CallMessage; own: boolean }) {
  const c = useColors();
  const fg = own ? c.bubbleOutText : c.text;
  return (
    <Animated.View entering={FadeInDown.duration(160)} style={[styles.msg, own ? { alignSelf: 'flex-end', backgroundColor: c.bubbleOut } : { backgroundColor: c.bubbleIn }]}>
      {own ? null : <Text style={{ color: c.accent, fontSize: 13, fontWeight: '700' }}>{m.author.name}</Text>}
      <Text selectable style={{ color: fg, fontSize: 15.5, lineHeight: 21 }}>
        {m.text.split(URL_RE).map((p, i) =>
          i % 2 ? (
            <Text key={i} style={{ textDecorationLine: 'underline' }} onPress={() => Linking.openURL(p).catch(() => {})}>
              {p}
            </Text>
          ) : (
            <EmojiInline key={i} text={p} />
          ),
        )}
      </Text>
      <Text style={{ color: own ? c.bubbleOutMuted : c.textMuted, fontSize: 11, alignSelf: 'flex-end' }}>{timeOf(m.created_at)}</Text>
    </Animated.View>
  );
}

/** Поверх звонка: новое сообщение чата и гости в зале ожидания. */
export function CallNotes({ top, onOpenChat }: { top: number; onOpenChat: () => void }) {
  const { toast, waiting } = useCallRoom();
  const [busy, setBusy] = useState('');
  const decide = (id: string, action: 'admit' | 'deny') => {
    setBusy(id);
    decideGuest(id, action)
      .then(() => action === 'admit' && success())
      .catch((e: any) => Alert.alert('Не получилось', e.message))
      .finally(() => setBusy(''));
  };
  return (
    <View style={[styles.notes, { top }]} pointerEvents="box-none">
      {waiting.slice(0, 3).map((g) => (
        <Animated.View key={g.id} entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(150)} style={styles.note}>
          <Avatar size={34} letter={g.name[0]} seed={g.name.length} />
          <View style={{ flex: 1 }}>
            <Text style={styles.noteName} numberOfLines={1}>
              {g.name}
            </Text>
            <Text style={styles.noteText}>Гость ждёт, когда вы впустите</Text>
          </View>
          <Press disabled={busy === g.id} onPress={() => decide(g.id, 'deny')} style={[styles.noteBtn, { backgroundColor: 'rgba(255,255,255,0.16)' }]} accessibilityLabel={`Отклонить: ${g.name}`}>
            <Ionicons name="close" size={18} color="#fff" />
          </Press>
          <Press disabled={busy === g.id} onPress={() => decide(g.id, 'admit')} style={[styles.noteBtn, { backgroundColor: '#15803d' }]} accessibilityLabel={`Впустить: ${g.name}`}>
            <Ionicons name="checkmark" size={18} color="#fff" />
          </Press>
        </Animated.View>
      ))}
      {toast ? (
        <Animated.View key={toast.id} entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(150)}>
          <Press scaleTo={0.98} onPress={onOpenChat} style={styles.note}>
            <Ionicons name="chatbubble-ellipses" size={20} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={styles.noteName} numberOfLines={1}>
                {toast.author.name}
              </Text>
              <Text style={styles.noteText} numberOfLines={2}>
                {toast.text}
              </Text>
            </View>
          </Press>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 44, maxHeight: 130, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, fontSize: 16 },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  msg: { alignSelf: 'flex-start', maxWidth: '84%', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7 },
  notes: { position: 'absolute', left: 12, right: 12, gap: 8 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 18, backgroundColor: 'rgba(20,28,24,0.94)' },
  noteName: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  noteText: { color: 'rgba(255,255,255,0.75)', fontSize: 13 },
  noteBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
