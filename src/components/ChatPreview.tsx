import { useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { ChatAvatar, chatTitle } from '@/components/ChatRow';
import { FocusRoom } from '@/components/FocusMenu';
import { MessageBubble } from '@/components/MessageBubble';
import { api } from '@/lib/api';
import { getCached, readCached } from '@/lib/cache';
import { albumRun } from '@/lib/compose';
import { presence, sameDay, dayLabel } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/lib/theme';
import type { ChatItem, Message } from '@/lib/types';

const noop = () => {};
const PREVIEW_COUNT = 30;
/** Индексы строк: альбом — одна строка с его первого сообщения. */
function starts(list: Message[]) {
  const out: number[] = [];
  for (let i = 0; i < list.length; i += albumRun(list, i)) out.push(i);
  return out;
}

/**
 * Предпросмотр переписки по долгому нажатию на чат (как в Telegram): последние сообщения можно
 * прокрутить, прочитанными они НЕ отмечаются — берём chat-messages, а не join/chat-data.
 * Тап — открыть чат.
 */
export function ChatPreview({ chat, onOpen }: { chat: ChatItem; onOpen: () => void }) {
  const c = useColors();
  const { user } = useAuth();
  const { height: H } = useWindowDimensions();
  // не выше, чем оставляет меню под карточкой (маленький экран, длинный список действий); ширину задаёт FocusMenu
  const room = useContext(FocusRoom);
  // снимок ленты, который пишет ChatView (msg_<id>): показываем сразу, свежее — поверх
  const key = `msg_${chat.id}`;
  // в снимке до 300 сообщений — в предпросмотре хватит последних, как и с сервера
  const tail = (v?: { messages: Message[] }) => v?.messages.slice(-PREVIEW_COUNT) ?? null;
  const [messages, setMessages] = useState<Message[] | null>(() => tail(getCached<{ messages: Message[] }>(key)));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const scroll = useRef<ScrollView>(null);

  useEffect(() => {
    let live = true;
    // в памяти нет — с диска; ответ сети, если пришёл раньше, не затираем
    if (!getCached(key)) readCached<{ messages: Message[] }>(key).then((v) => live && v && setMessages((m) => m ?? tail(v)));
    api<{ messages: Message[] }>(`/messenger/api/chat-messages/${chat.id}/`, { query: { per_page: PREVIEW_COUNT } })
      .then((r) => live && setMessages(r.messages.map((m) => ({ ...m, is_own: m.sender_id === user?.id }))))
      // раньше ошибка показывалась как «Сообщений пока нет» — хотя переписка есть, это не пустой чат
      .catch((e) => live && setError(e?.message || 'Нет соединения'));
    return () => {
      live = false;
    };
  }, [key, chat.id, user?.id, attempt]);

  const sub = chat.is_group ? 'группа' : presence(chat.other_user);
  const retry = () => {
    setError('');
    setAttempt((n) => n + 1);
  };
  const retryGesture = Gesture.Tap().onEnd((_e, ok) => {
    if (ok) runOnJS(retry)();
  });
  // Тап открывает чат, но прокрутку не перехватывает: жест касания срывается, как только палец
  // поехал, и прокрутку забирает ScrollView (раньше Pressable на всей карточке не давал листать).
  // По «Повторить» внутри карточки открытие ждёт, пока повтор не откажется, — иначе сработали бы оба.
  const tapGesture = Gesture.Tap()
    .maxDistance(10)
    .requireExternalGestureToFail(retryGesture)
    .onEnd((_e, ok) => {
      if (ok) runOnJS(onOpen)();
    });
  const errorLine = error ? (
    <GestureDetector gesture={retryGesture}>
      <View style={styles.error} accessibilityRole="button" accessibilityLabel="Повторить загрузку">
        <Text style={{ color: c.text, fontWeight: '600', textAlign: 'center' }}>Не удалось загрузить переписку</Text>
        <Text style={{ color: c.textMuted, fontSize: 13, textAlign: 'center', marginTop: 2 }}>{error}</Text>
        <Text style={{ color: c.accent, fontWeight: '700', marginTop: 8 }}>Повторить</Text>
      </View>
    </GestureDetector>
  ) : null;
  return (
    <GestureDetector gesture={tapGesture}>
    <View style={[styles.card, { width: room.width, height: Math.min(H * 0.55, 520, room.height), backgroundColor: c.bg, borderColor: c.border }]}>
      <View style={[styles.head, { borderBottomColor: c.border, backgroundColor: c.surface }]}>
        <ChatAvatar chat={chat} size={36} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }} numberOfLines={1}>
            {chatTitle(chat)}
          </Text>
          {sub ? <Text style={{ color: c.textMuted, fontSize: 12 }}>{sub}</Text> : null}
        </View>
      </View>
      {!messages ? (
        errorLine ?? <ActivityIndicator color={c.accent} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView ref={scroll} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })} contentContainerStyle={{ paddingVertical: 8 }}>
          {starts(messages).map((i) => {
            const m = messages[i];
            const n = albumRun(messages, i);
            return (
            <View key={m.id} pointerEvents="none">
              {!i || !sameDay(messages[i - 1].created_at, m.created_at) ? (
                <Text style={[styles.day, { color: c.textMuted }]}>{dayLabel(m.created_at)}</Text>
              ) : null}
              <MessageBubble
                m={m}
                album={n > 1 ? messages.slice(i, i + n) : undefined}
                showSender={chat.is_group && (!i || messages[i - 1].sender_id !== m.sender_id)}
                onLongPress={noop}
                onOpenImage={noop}
                onOpenVideo={noop}
                onOpenFile={noop}
                onReplyPress={noop}
                onReact={noop}
                rowWidth={room.width}
              />
            </View>
            );
          })}
          {/* из кэша показали, а обновить не вышло — строка ошибки под перепиской */}
          {errorLine ?? (!messages.length ? <Text style={{ color: c.textMuted, textAlign: 'center', marginTop: 40 }}>Сообщений пока нет</Text> : null)}
        </ScrollView>
      )}
    </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'center', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  day: { textAlign: 'center', fontSize: 12, marginVertical: 6 },
  error: { alignItems: 'center', paddingHorizontal: 16, paddingVertical: 20 },
});
