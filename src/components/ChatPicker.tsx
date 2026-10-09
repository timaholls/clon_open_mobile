import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatAvatar, chatTitle } from '@/components/ChatRow';
import { useChats } from '@/lib/chats';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';

/** Выбор чата — для пересылки. */
export function ChatPicker({ visible, title, onPick, onClose }: { visible: boolean; title: string; onPick: (c: ChatItem) => void; onClose: () => void }) {
  const c = useColors();
  const { chats } = useChats();
  const [q, setQ] = useState('');
  const list = q.trim() ? chats.filter((x) => chatTitle(x).toLowerCase().includes(q.trim().toLowerCase())) : chats;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet">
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
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                onPick(item);
                setQ('');
              }}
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
