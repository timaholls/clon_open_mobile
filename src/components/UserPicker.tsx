import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, ErrorState } from '@/components/ui';
import { api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { useStableCallback } from '@/lib/hooks';
import { useColors } from '@/lib/theme';
import type { UserShort } from '@/lib/types';

/** Все сотрудники по алфавиту — общий кэш 'contacts' у «Контактов» и выбора участников. */
export const fetchUsers = () =>
  api<{ users: UserShort[] }>('/messenger/api/all-users/').then((r) => r.users.sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru')));

// memo: ввод в поиске или в названии группы не перерисовывает все строки
const UserRow = memo(function UserRow({ u, on, onToggle }: { u: UserShort; on: boolean; onToggle: (u: UserShort) => void }) {
  const c = useColors();
  return (
    <Pressable onPress={() => onToggle(u)} unstable_pressDelay={100} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <Avatar size={44} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.avatar_letter} seed={u.id} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontWeight: '600' }} numberOfLines={1}>
          {u.full_name}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={1}>
          {u.department}
        </Text>
      </View>
      <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? c.accent : c.textMuted} />
    </Pressable>
  );
});

/** Список сотрудников с поиском и галочками. exclude — уже участники. */
export const UserList = memo(function UserList({ selected, onToggle, exclude }: { selected: Set<number>; onToggle: (u: UserShort) => void; exclude?: Set<number> }) {
  const c = useColors();
  const { data: users, error, reload } = useCached('contacts', fetchUsers, true);
  const [q, setQ] = useState('');
  const toggle = useStableCallback(onToggle);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (users ?? []).filter((u) => !exclude?.has(u.id) && (!s || `${u.full_name} ${u.username} ${u.department}`.toLowerCase().includes(s)));
  }, [users, q, exclude]);

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.search, { backgroundColor: c.surface }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput value={q} onChangeText={setQ} placeholder="Поиск сотрудника" placeholderTextColor={c.textMuted} style={{ flex: 1, color: c.text, fontSize: 15 }} />
      </View>
      {!users ? (
        error ? (
          <ErrorState text={error} onRetry={reload} />
        ) : (
          <RowsSkeleton avatar={44} rowStyle={styles.row} />
        )
      ) : (
        <FlatList
          data={list}
          keyExtractor={(u) => String(u.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => <UserRow u={item} on={selected.has(item.id)} onToggle={toggle} />}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, height: 44, borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
});
