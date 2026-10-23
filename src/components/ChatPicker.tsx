import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatAvatar, chatTitle } from '@/components/ChatRow';
import { api } from '@/lib/api';
import { loadChats, useChats } from '@/lib/chats';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';

/** Чат из search-users (docs/API.md) — у него только то, что нужно для строки и адреса пересылки. */
type FoundChat = {
  chat_id: number;
  is_group: boolean;
  title: string;
  avatar_letter?: string;
  avatar_url?: string;
  avatar_thumb_url?: string;
  is_self?: boolean;
  other_user_id?: number;
};
const toItem = (x: FoundChat): ChatItem => ({
  id: x.chat_id,
  is_group: x.is_group,
  title: x.title,
  avatar_letter: x.avatar_letter,
  avatar_url: x.avatar_url,
  avatar_thumb_url: x.avatar_thumb_url,
  // other_user — получатель личного сообщения (targetOfChat), имя — заголовок строки
  other_user: x.is_group
    ? undefined
    : {
        id: x.other_user_id ?? 0,
        name: x.title,
        avatar_letter: x.avatar_letter ?? '',
        avatar_url: x.avatar_url ?? '',
        avatar_thumb_url: x.avatar_thumb_url,
        is_self: !!x.is_self,
        status: 'Offline',
        last_seen: null,
      },
  unread_count: 0,
  is_pinned: false,
  last_message: null,
  last_activity: '',
});

/** Выбор чата — для пересылки. */
export function ChatPicker({ visible, title, onPick, onClose }: { visible: boolean; title: string; onPick: (c: ChatItem) => void; onClose: () => void }) {
  const c = useColors();
  const { chats, hasMore } = useChats();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  // загружены не все страницы списка — от 2 символов ищем ещё и на сервере;
  // ответ помечен запросом: найденное по прошлому тексту под новым не показываем
  const [found, setFound] = useState<{ q: string; chats: ChatItem[] }>({ q: '', chats: [] });
  useEffect(() => {
    if (needle.length < 2) return;
    let live = true; // запоздавший ответ на прошлый текст не затрёт свежий
    const t = setTimeout(() => {
      api<{ chats?: FoundChat[] }>('/messenger/api/search-users/', { query: { q: needle } })
        .then((r) => live && setFound({ q: needle, chats: (r.chats ?? []).map(toItem) }))
        .catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [needle]);
  const local = needle ? chats.filter((x) => chatTitle(x).toLowerCase().includes(needle)) : chats;
  const server = found.q === needle ? found.chats.filter((x) => !local.some((l) => l.id === x.id)) : [];
  const list = server.length ? [...local, ...server] : local;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" allowSwipeDismissal>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={styles.head}>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800', flex: 1 }}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Закрыть">
            <Ionicons name="close" size={26} color={c.text} />
          </Pressable>
        </View>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Поиск чата"
          placeholderTextColor={c.textMuted}
          style={[styles.search, { backgroundColor: c.surface, color: c.text }]}
        />
        <FlatList
          data={list}
          keyExtractor={(x) => String(x.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // без поиска — догружаем список, как на экране чатов
          onEndReached={() => hasMore && !needle && loadChats(true)}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onPick(item);
                setQ('');
              }}
              unstable_pressDelay={100}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
            >
              <ChatAvatar chat={item} size={44} />
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                {chatTitle(item)}
              </Text>
            </Pressable>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', padding: 16 },
  search: { marginHorizontal: 16, marginBottom: 8, height: 44, borderRadius: 14, paddingHorizontal: 14, fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
