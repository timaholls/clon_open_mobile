import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ScreenHeader } from '@/components/ui';
import { loadChats } from '@/lib/chats';
import { success } from '@/lib/haptics';
import { sendToLine } from '@/lib/lines';
import { newNonce } from '@/lib/outbox';
import { useColors } from '@/lib/theme';

/** Первое сообщение в подразделение: обращения ещё нет, его создаёт само сообщение. */
export default function LineStart() {
  const c = useColors();
  const p = useLocalSearchParams<{ sub: string; dept?: string; shared?: string; title: string }>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // один ключ на все попытки: ответ потерялся — повтор не задвоит обращение
  const nonce = useRef('');
  const send = async () => {
    if (!nonce.current) nonce.current = newNonce();
    setBusy(true);
    await sendToLine({ subdivision: Number(p.sub), department: p.dept ? Number(p.dept) : null, shared: p.shared === '1' }, text.trim(), nonce.current)
      .then(({ message }) => {
        success();
        loadChats();
        if (message.chat_id) router.replace({ pathname: '/chat/[id]', params: { id: String(message.chat_id) } });
        else router.back();
      })
      .catch((e: any) => {
        setBusy(false);
        Alert.alert('Не отправлено', e.message);
      });
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title={p.title || 'Подразделение'} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, padding: 16, gap: 12 }}>
        <Text style={{ color: c.textMuted, fontSize: 14.5, lineHeight: 20 }}>
          {p.shared === '1' ? 'Сообщение увидят все сотрудники подразделения.' : 'Сообщение увидят сотрудники, которые сейчас на смене. Ответят в этом же чате.'}
        </Text>
        <TextInput
          autoFocus
          multiline
          value={text}
          onChangeText={setText}
          placeholder="Ваше сообщение…"
          placeholderTextColor={c.textMuted}
          maxLength={8000}
          style={[styles.input, { backgroundColor: c.surface, color: c.text }]}
        />
        <View>
          <Button title="Отправить" onPress={send} loading={busy} disabled={!text.trim()} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  input: { flex: 1, maxHeight: 260, borderRadius: 18, padding: 14, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
});
