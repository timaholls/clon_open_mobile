import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useDeferredValue, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTabBarSpace } from '@/components/GlassTabBar';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, Empty, ErrorState, IconButton, LargeTitle, SearchField, useCollapsingTitle, useReveal } from '@/components/ui';
import Animated from 'react-native-reanimated';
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
  const barSpace = useTabBarSpace();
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

  const { onScroll, bar } = useCollapsingTitle('Контакты');
  const reveal = useReveal(!!users);
  const top = (
    <>
      <LargeTitle title="Контакты" right={<IconButton name="people-outline" label="Создать группу" onPress={() => router.navigate('/new-group')} />} />
      <SearchField value={q} onChange={setQ} placeholder="Имя, @username или отдел" style={{ marginTop: 8, marginBottom: 4 }} />
    </>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      {!users ? (
        <>
          {top}
          {error ? <ErrorState text={error} onRetry={reload} /> : <RowsSkeleton header count={10} avatar={46} rowStyle={styles.row} />}
        </>
      ) : (
        // заголовок и поиск — в начале списка: уезжают с прокруткой, сверху проявляется маленький заголовок
        <Animated.FlatList
          style={reveal}
          onScroll={onScroll}
          scrollEventThrottle={16}
          data={list}
          contentContainerStyle={{ paddingBottom: barSpace }}
          keyExtractor={(u) => String(u.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <>
              {top}
              {list.length ? <Text style={[styles.section, { color: c.textMuted }]}>СОТРУДНИКИ · {list.length}</Text> : null}
            </>
          }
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
      {users ? bar : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 13, fontWeight: '500', letterSpacing: 0.3, marginLeft: 16, marginTop: 16, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
