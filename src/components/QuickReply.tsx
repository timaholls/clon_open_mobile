import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Press } from '@/components/Press';
import { ChatPreview } from '@/components/ChatPreview';
import { FocusRoom } from '@/components/FocusMenu';
import { useAuth } from '@/lib/auth';
import { tap } from '@/lib/haptics';
import { targetOfChat } from '@/lib/messages';
import { enqueue } from '@/lib/outbox';
import { fieldFont } from '@/lib/emojiFont';
import { useColors } from '@/lib/theme';
import type { ChatItem, Message } from '@/lib/types';

/**
 * Быстрый ответ из списка чатов (свайп «Ответить» или меню): последние сообщения — тот же
 * предпросмотр, что по долгому нажатию (chat-messages, прочитанными не отмечает), и поле ввода.
 * Отправка — через очередь (outbox): без сети сообщение не теряется и уйдёт само.
 */
export function QuickReply({
  chat,
  onClose,
  onOpen,
  onSent,
}: {
  chat: ChatItem | null;
  onClose: () => void;
  /** тап по переписке — открыть чат целиком */
  onOpen: (chat: ChatItem) => void;
  /** ответили — значит, прочитали: список отмечает чат прочитанным */
  onSent?: (chat: ChatItem) => void;
}) {
  // при затухании окна показываем прежний чат, а не пустую шторку (как Sheet)
  const [shown, setShown] = useState(chat);
  if (chat && chat !== shown) setShown(chat);
  return (
    <Modal visible={!!chat} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* Modal — отдельное окно: свои безопасные отступы и корень жестов (предпросмотр на RNGH) */}
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
            <Pressable style={[StyleSheet.absoluteFill, styles.dim]} onPress={onClose} accessibilityLabel="Закрыть" />
            {/* key: черновик поля не переезжает в другой чат */}
            {shown ? <Body key={shown.id} chat={shown} onClose={onClose} onOpen={onOpen} onSent={onSent} /> : null}
          </KeyboardAvoidingView>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

function Body({ chat, onClose, onOpen, onSent }: { chat: ChatItem; onClose: () => void; onOpen: (chat: ChatItem) => void; onSent?: (chat: ChatItem) => void }) {
  const c = useColors();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [text, setText] = useState('');
  // переписка не выше 40% экрана: с открытой клавиатурой и полем она должна поместиться целиком
  const room = { width: Math.min(width - 24, 520), height: height * 0.4 };

  const send = () => {
    const content = text.trim();
    if (!content || !user) return;
    tap();
    // заглушка того же вида, что у ChatView: очередь отдаст её открытому чату (часики) и заменит ответом
    const pending: Message = {
      id: Date.now() + Math.random() - 1e13, // временный отрицательный id, как tempId() в ChatView
      content,
      sender_id: user.id,
      sender_name: user.full_name || user.username,
      created_at: new Date().toISOString(),
      edited_at: null,
      is_own: true,
      is_read: false,
      has_attachment: false,
      attachment: null,
      reply_to: null,
      is_revoked: false,
      reactions: [],
      pending: true,
    };
    enqueue({ chatId: chat.id, target: targetOfChat(chat, user.id), content, replyTo: null, pending });
    onSent?.(chat);
    onClose();
  };

  return (
    <View style={[styles.body, { paddingBottom: insets.bottom + 12 }]}>
      <FocusRoom.Provider value={room}>
        <ChatPreview chat={chat} onOpen={() => onOpen(chat)} />
      </FocusRoom.Provider>
      <View style={[styles.bar, { width: room.width, backgroundColor: c.surface, borderColor: c.border }]}>
        <TextInput
          autoFocus
          value={text}
          onChangeText={setText}
          placeholder="Ответить…"
          placeholderTextColor={c.textMuted}
          multiline
          maxLength={8000}
          style={[styles.input, { backgroundColor: c.surface2, color: c.text }, fieldFont(text)]}
        />
        <Press
          haptic="none"
          onPress={send}
          disabled={!text.trim()}
          accessibilityLabel="Отправить"
          style={[styles.send, { backgroundColor: c.accentFill, opacity: text.trim() ? 1 : 0.4 }]}
        >
          <Ionicons name="send" size={18} color="#fff" />
        </Press>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  body: { marginTop: 'auto', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 8, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 42, maxHeight: 120, borderRadius: 18, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  send: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
