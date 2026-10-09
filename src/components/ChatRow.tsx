import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from '@/components/ui';
import { shortWhen } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';

export const chatTitle = (c: ChatItem) => (c.is_group ? c.title || 'Группа' : c.other_user?.name || 'Чат');

export function ChatAvatar({ chat, size = 52 }: { chat: ChatItem; size?: number }) {
  const u = chat.other_user;
  if (u?.is_self) return <Avatar icon="bookmark" size={size} />;
  return (
    <Avatar
      size={size}
      url={u?.avatar_url}
      letter={chat.is_group ? chat.avatar_letter : u?.avatar_letter}
      online={!chat.is_group && u?.status === 'Online'}
      seed={chat.id}
    />
  );
}

export const ChatRow = memo(function ChatRow({
  chat,
  onPress,
  onLongPress,
}: {
  chat: ChatItem;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const c = useColors();
  const m = chat.last_message;
  const unread = chat.unread_count > 0;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surface2 : 'transparent' }]}
    >
      <ChatAvatar chat={chat} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.line}>
          {chat.is_group ? <Ionicons name="people" size={14} color={c.textMuted} /> : null}
          <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
            {chatTitle(chat)}
          </Text>
          {chat.is_muted ? <Ionicons name="volume-mute" size={14} color={c.textMuted} /> : null}
          {chat.is_pinned ? <Ionicons name="pin" size={13} color={c.textMuted} /> : null}
          <Text style={{ color: unread ? c.accent : c.textMuted, fontSize: 12, marginLeft: 'auto' }}>
            {shortWhen(m?.created_at || chat.last_activity)}
          </Text>
        </View>
        <View style={[styles.line, { marginTop: 4 }]}>
          {m?.is_own ? (
            <Ionicons name={m.own_is_read ? 'checkmark-done' : 'checkmark'} size={15} color={m.own_is_read ? c.accent : c.textMuted} />
          ) : null}
          <Text style={{ flex: 1, color: c.textMuted, fontSize: 14 }} numberOfLines={1}>
            {m ? `${m.is_own && chat.is_group ? 'Вы: ' : ''}${m.content || 'Вложение'}` : 'Нет сообщений'}
          </Text>
          {unread ? (
            <View style={[styles.badge, { backgroundColor: chat.is_muted ? c.textMuted : c.accentFill }]}>
              <Text style={styles.badgeText}>{chat.unread_count > 99 ? '99+' : chat.unread_count}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
