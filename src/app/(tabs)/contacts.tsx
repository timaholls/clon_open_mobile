import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useDeferredValue, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, Empty, ErrorState, IconButton } from '@/components/ui';
import { fetchUsers } from '@/components/UserPicker';
import { useCached } from '@/lib/cache';
import { startCall } from '@/lib/calls';
import { openDm, openUser } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import type { UserShort } from '@/lib/types';

// memo: ввод в поиске не перерисовывает все строки
const ContactRow = memo(function ContactRow({ u }: { u: UserShort }) {
  const c = useColors();
  return (
    <Pressable onPress={() => openUser(u.id)} style={({ pressed }) => [styles.row, { borderBottomColor: c.border, opacity: pressed ? 0.6 : 1 }]}>
      <Avatar size={46} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.avatar_letter} seed={u.id} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {u.full_name || u.username}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={1}>
          {u.department}
        </Text>
      </View>
      <Pressable onPress={() => openDm(u.id)} hitSlop={10} accessibilityLabel={`Написать ${u.full_name}`}>
        <Ionicons name="chatbubble-outline" size={22} color={c.accent} />
      </Pressable>
      {/* без сборки с LiveKit (Expo Go) startCall сам объяснит, что звонки недоступны */}
      <Pressable
        onPress={() => startCall({ user_id: u.id }, false, { name: u.full_name || u.username, avatar: u.avatar_thumb_url || u.avatar_url })}
        hitSlop={10}
        accessibilityLabel={`Позвонить ${u.full_name}`}
      >
        <Ionicons name="call-outline" size={22} color={c.accent} />
      </Pressable>
    </Pressable>
  );
});

export default function Contacts() {
  const c = useColors();
  // тот же кэш, что у выбора участников; с диска — список виден сразу при следующем запуске
  const { data: users, error, reload } = useCached('contacts', fetchUsers, true);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // строка поиска на человека — один раз на список, а не на каждую букву
  const haystack = useMemo(() => (users ?? []).map((u) => `${u.full_name} ${u.username} ${u.department}`.toLowerCase()), [users]);
  // фильтр отстаёт от поля ввода: буква появляется сразу, список догоняет
  const dq = useDeferredValue(q);
  const list = useMemo(() => {
    const s = dq.trim().toLowerCase().replace(/^@/, '');
    if (!users || !s) return users ?? [];
    return users.filter((_, i) => haystack[i].includes(s));
  }, [users, haystack, dq]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: c.text }]}>Контакты</Text>
        <IconButton name="people-outline" label="Создать группу" onPress={() => router.navigate('/new-group')} />
      </View>
      <View style={[styles.search, { backgroundColor: c.surface }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Имя, @username или отдел"
          placeholderTextColor={c.textMuted}
          style={{ flex: 1, color: c.text, fontSize: 15 }}
        />
      </View>
      {!users ? (
        error ? (
          <ErrorState text={error} onRetry={reload} />
        ) : (
          <RowsSkeleton header count={10} avatar={46} rowStyle={styles.row} />
        )
      ) : (
        <FlatList
          data={list}
          keyExtractor={(u) => String(u.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={list.length ? <Text style={[styles.section, { color: c.textMuted }]}>СОТРУДНИКИ · {list.length}</Text> : null}
          ListEmptyComponent={<Empty icon="people-outline" title="Никого не нашли" />}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={c.accent}
              onRefresh={() => {
                setRefreshing(true);
                reload().finally(() => setRefreshing(false));
              }}
            />
          }
          renderItem={({ item }) => <ContactRow u={item} />}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginTop: 12 },
  title: { fontSize: 30, fontWeight: '800' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 16, marginBottom: 4, paddingHorizontal: 14, height: 44, borderRadius: 14 },
  section: { fontSize: 12, fontWeight: '700', letterSpacing: 1.2, marginLeft: 16, marginTop: 16, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
