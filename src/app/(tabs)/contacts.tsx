import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Empty, IconButton, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { openDm, openUser } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import type { UserShort } from '@/lib/types';

export default function Contacts() {
  const c = useColors();
  const [users, setUsers] = useState<UserShort[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = () =>
    api<{ users: UserShort[] }>('/messenger/api/all-users/')
      .then((r) => {
        setUsers(r.users.sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru')));
        setError('');
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^@/, '');
    if (!users || !s) return users ?? [];
    return users.filter((u) => `${u.full_name} ${u.username} ${u.department}`.toLowerCase().includes(s));
  }, [users, q]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: c.text }]}>Контакты</Text>
        <IconButton name="people-outline" label="Создать группу" onPress={() => router.push('/new-group')} />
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
      {!users && !error ? (
        <Loading />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(u) => String(u.id)}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={list.length ? <Text style={[styles.section, { color: c.textMuted }]}>СОТРУДНИКИ · {list.length}</Text> : null}
          ListEmptyComponent={<Empty icon={error ? 'cloud-offline-outline' : 'people-outline'} title={error ? 'Не удалось загрузить' : 'Никого не нашли'} text={error} />}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={c.accent}
              onRefresh={() => {
                setRefreshing(true);
                load().finally(() => setRefreshing(false));
              }}
            />
          }
          renderItem={({ item: u }) => (
            <Pressable onPress={() => openUser(u.id)} style={({ pressed }) => [styles.row, { borderBottomColor: c.border, opacity: pressed ? 0.6 : 1 }]}>
              <Avatar size={46} url={u.avatar_url} letter={u.avatar_letter} seed={u.id} />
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
            </Pressable>
          )}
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
