import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, ErrorState } from '@/components/ui';
import { api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { tap, useStableCallback } from '@/lib/hooks';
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

const NO_DEPT = 'Без отдела';

/** Чип отдела: сколько выбрано из скольких; все — залит, часть — подкрашен, никто — контур. */
const DeptChip = memo(function DeptChip({ name, picked, total, onPress }: { name: string; picked: number; total: number; onPress: (name: string) => void }) {
  const c = useColors();
  const all = picked === total;
  const some = picked > 0 && !all;
  return (
    <Pressable
      onPress={() => onPress(name)}
      accessibilityRole="button"
      accessibilityLabel={`${all ? 'Снять' : 'Выбрать'} отдел ${name}: ${picked} из ${total}`}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: all || some ? c.accent : c.border, backgroundColor: all ? c.accentFill : some ? c.accent + '22' : c.surface },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Ionicons name={all ? 'checkmark-circle' : some ? 'remove-circle' : 'people-outline'} size={16} color={all ? '#fff' : some ? c.accent : c.textMuted} />
      <Text style={{ color: all ? '#fff' : c.text, fontWeight: '600', maxWidth: 180 }} numberOfLines={1}>
        {name}
      </Text>
      <Text style={{ color: all ? '#fff' : c.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] }}>{some ? `${picked}/${total}` : total}</Text>
    </Pressable>
  );
});

/**
 * Список сотрудников с поиском и галочками. exclude — уже участники.
 * Сверху — отделы чипами: нажатие отмечает весь отдел (или снимает, если отмечен целиком).
 * Отдел — поле department сотрудника; отдельного справочника на сервере нет.
 */
export const UserList = memo(function UserList({ selected, onToggle, exclude }: { selected: Set<number>; onToggle: (u: UserShort) => void; exclude?: Set<number> }) {
  const c = useColors();
  const { data: users, error, reload } = useCached('contacts', fetchUsers, true);
  const [q, setQ] = useState('');
  const toggle = useStableCallback(onToggle);

  const available = useMemo(() => (users ?? []).filter((u) => !exclude?.has(u.id)), [users, exclude]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return available.filter((u) => !s || `${u.full_name} ${u.username} ${u.department}`.toLowerCase().includes(s));
  }, [available, q]);
  // отделы по алфавиту, «Без отдела» — в конце; при поиске — только совпавшие по названию
  const depts = useMemo(() => {
    const by = new Map<string, UserShort[]>();
    available.forEach((u) => {
      const d = u.department?.trim() || NO_DEPT;
      by.set(d, [...(by.get(d) ?? []), u]);
    });
    const s = q.trim().toLowerCase();
    return [...by.entries()]
      .filter(([d]) => !s || d.toLowerCase().includes(s))
      .sort(([a], [b]) => (a === NO_DEPT ? 1 : b === NO_DEPT ? -1 : a.localeCompare(b, 'ru')));
  }, [available, q]);
  // весь отдел отмечен — снять всех, иначе добавить недостающих (onToggle у экранов функциональный)
  const pickDept = useStableCallback((name: string) => {
    const people = depts.find(([d]) => d === name)?.[1] ?? [];
    const all = people.every((u) => selected.has(u.id));
    tap();
    people.filter((u) => selected.has(u.id) === all).forEach((u) => onToggle(u));
  });

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.search, { backgroundColor: c.surface }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput value={q} onChangeText={setQ} placeholder="Поиск сотрудника" placeholderTextColor={c.textMuted} style={{ flex: 1, color: c.text, fontSize: 15 }} />
      </View>
      {depts.length > 1 || (depts.length === 1 && q.trim()) ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={styles.chips}>
          {depts.map(([d, people]) => (
            <DeptChip key={d} name={d} total={people.length} picked={people.reduce((n, u) => n + (selected.has(u.id) ? 1 : 0), 0)} onPress={pickDept} />
          ))}
        </ScrollView>
      ) : null}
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
  chips: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1 },
});
