import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatAvatar, ChatRow, chatTitle } from '@/components/ChatRow';
import { Avatar, Empty, IconButton, Sheet, type SheetAction } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { loadChats, patchChat, removeChat, useChats } from '@/lib/chats';
import { openChat, openDm } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import type { ChatItem, Folder, UserShort } from '@/lib/types';
import { socket } from '@/lib/ws';

type Filter = 'all' | 'dm' | 'groups' | number; // number — id папки

export default function Chats() {
  const c = useColors();
  const { user } = useAuth();
  const { chats, loading, hasMore, error } = useChats();
  const [filter, setFilter] = useState<Filter>('all');
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderChats, setFolderChats] = useState<ChatItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ users: UserShort[]; chats: any[] } | null>(null);
  const [menuChat, setMenuChat] = useState<ChatItem | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [online, setOnline] = useState(true);
  const [netDetail, setNetDetail] = useState('');

  useEffect(
    () =>
      socket.subscribe((e) => {
        if (e.type !== '_status') return;
        setOnline(e.online);
        setNetDetail(e.detail || '');
      }),
    [],
  );

  const loadFolders = useCallback(() => {
    api<{ folders: Folder[] }>('/messenger/api/folders/').then((r) => setFolders(r.folders)).catch(() => {});
  }, []);
  // папки могли создать/переименовать на экране «Папки» — перечитываем при возврате
  useFocusEffect(loadFolders);

  // Папка: состав — с сервера (в общем списке загружены не все чаты), а строки, что уже
  // есть в общем списке, берём оттуда — там живые счётчики и последние сообщения.
  useEffect(() => {
    if (typeof filter !== 'number') return setFolderChats(null);
    setFolderChats(null);
    api<{ chats: ChatItem[] }>(`/messenger/api/folders/${filter}/chats/`)
      .then((r) => setFolderChats(r.chats))
      .catch(() => setFolderChats([]));
  }, [filter]);

  // Поиск людей и чатов — на сервере, от 2 символов.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFound(null);
    const t = setTimeout(() => {
      api('/messenger/api/search-users/', { query: { q } }).then(setFound).catch(() => setFound({ users: [], chats: [] }));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const pinned = chats.filter((x) => x.is_pinned);
  const visible = useMemo(() => {
    if (filter === 'dm') return chats.filter((x) => !x.is_group);
    if (filter === 'groups') return chats.filter((x) => x.is_group);
    if (typeof filter === 'number') {
      const live = new Map(chats.map((x) => [x.id, x]));
      return (folderChats ?? []).map((x) => live.get(x.id) ?? x);
    }
    return chats;
  }, [chats, filter, folderChats]);

  const chatActions = (ch: ChatItem): SheetAction[] => [
    {
      label: ch.is_pinned ? 'Открепить' : 'Закрепить',
      icon: 'pin-outline',
      onPress: () =>
        api(`/messenger/api/chat/${ch.id}/pin/`, { method: 'POST' })
          .then((r) => patchChat(ch.id, { is_pinned: r.is_pinned }))
          .catch((e) => Alert.alert('Ошибка', e.message)),
    },
    {
      label: ch.is_muted ? 'Включить уведомления' : 'Без звука',
      icon: ch.is_muted ? 'notifications-outline' : 'notifications-off-outline',
      onPress: () =>
        api(`/messenger/api/mute-chat/${ch.id}/`, { json: { mute: !ch.is_muted } })
          .then((r) => patchChat(ch.id, { is_muted: r.is_muted }))
          .catch((e) => Alert.alert('Ошибка', e.message)),
    },
    ...(ch.unread_count
      ? [
          {
            label: 'Отметить прочитанным',
            icon: 'checkmark-done-outline' as const,
            onPress: () =>
              api(`/messenger/api/mark-messages-read/${ch.id}/`, { method: 'POST' })
                .then(() => patchChat(ch.id, { unread_count: 0 }))
                .catch(() => {}),
          },
        ]
      : []),
    {
      label: 'Удалить чат',
      icon: 'trash-outline',
      danger: true,
      onPress: () =>
        Alert.alert('Удалить чат?', 'Чат скроется у вас и вернётся, когда придёт новое сообщение.', [
          { text: 'Отмена', style: 'cancel' },
          {
            text: 'Удалить',
            style: 'destructive',
            onPress: () =>
              api(`/messenger/api/delete-chat/${ch.id}/`, { method: 'POST' })
                .then(() => {
                  removeChat(ch.id);
                  setFolderChats((f) => f && f.filter((x) => x.id !== ch.id));
                })
                .catch((e) => Alert.alert('Ошибка', e.message)),
          },
        ]),
    },
  ];

  const tabs: { key: Filter; label: string; count?: number }[] = [
    { key: 'all', label: 'Все', count: chats.length },
    { key: 'dm', label: 'Личные' },
    { key: 'groups', label: 'Группы' },
    ...folders.map((f) => ({ key: f.id as Filter, label: f.name, count: f.unread_count || undefined })),
  ];

  const header = (
    <View>
      {pinned.length && filter === 'all' ? (
        <>
          <Text style={[styles.section, { color: c.textMuted }]}>Закреплённые</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 16 }}>
            {pinned.map((ch) => (
              <Pressable
                key={ch.id}
                onPress={() => openChat(ch.id)}
                onLongPress={() => setMenuChat(ch)}
                style={[styles.pinCard, { backgroundColor: c.surface, borderColor: c.border }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <ChatAvatar chat={ch} size={36} />
                  {ch.unread_count ? (
                    <View style={[styles.pinBadge, { backgroundColor: c.accentFill }]}>
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{ch.unread_count}</Text>
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={{ color: c.text, fontWeight: '700', marginTop: 10 }}>
                  {chatTitle(ch)}
                </Text>
                <Text numberOfLines={1} style={{ color: c.textMuted, fontSize: 12, marginTop: 2 }}>
                  {ch.last_message?.content || ' '}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {tabs.map((t) => {
          const active = t.key === filter;
          return (
            <Pressable
              key={String(t.key)}
              onPress={() => setFilter(t.key)}
              onLongPress={typeof t.key === 'number' ? () => router.push('/folders') : undefined}
              style={[styles.tab, active && { borderBottomColor: c.accent }]}
            >
              <Text style={{ color: active ? c.text : c.textMuted, fontWeight: active ? '700' : '500' }}>{t.label}</Text>
              {t.count ? (
                <View style={[styles.tabCount, { backgroundColor: c.surface2 }]}>
                  <Text style={{ color: c.textMuted, fontSize: 11 }}>{t.count}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={styles.top}>
        <View style={[styles.brand, { backgroundColor: c.accentFill }]}>
          <Ionicons name="chatbubbles" size={14} color="#fff" />
        </View>
        <Text style={[styles.brandText, { color: c.textMuted }]}>CHATCOM</Text>

        <Pressable style={{ marginLeft: 'auto' }} onPress={() => router.push('/(tabs)/settings')} accessibilityLabel="Профиль">
          <Avatar size={34} url={user?.avatar_url} letter={(user?.full_name || user?.username || '?')[0]} seed={user?.id} />
        </Pressable>
      </View>
      {!online ? (
        <Text style={{ color: c.danger, fontSize: 12, marginHorizontal: 16, marginTop: 6 }} selectable>
          Нет соединения… {netDetail}
        </Text>
      ) : null}
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: c.text }]}>Сообщения</Text>
        <IconButton name="create-outline" filled size={44} label="Новый чат" onPress={() => setNewMenu(true)} />
      </View>
      <View style={[styles.search, { backgroundColor: c.surface }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Поиск людей и чатов"
          placeholderTextColor={c.textMuted}
          style={{ flex: 1, color: c.text, fontSize: 15 }}
          returnKeyType="search"
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} accessibilityLabel="Очистить поиск">
            <Ionicons name="close-circle" size={18} color={c.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {found ? (
        <ScrollView keyboardShouldPersistTaps="handled">
          {found.chats.length ? <Text style={[styles.section, { color: c.textMuted }]}>Чаты</Text> : null}
          {found.chats.map((ch: any) => (
            <Pressable key={`c${ch.chat_id}`} style={styles.foundRow} onPress={() => openChat(ch.chat_id)}>
              <Avatar size={44} url={ch.avatar_url} letter={ch.avatar_letter} seed={ch.chat_id} icon={ch.is_self ? 'bookmark' : undefined} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{ch.title}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{ch.subtitle}</Text>
              </View>
            </Pressable>
          ))}
          {found.users.length ? <Text style={[styles.section, { color: c.textMuted }]}>Люди</Text> : null}
          {found.users.map((u) => (
            <Pressable key={`u${u.id}`} style={styles.foundRow} onPress={() => openDm(u.id)}>
              <Avatar size={44} url={u.avatar_url} letter={u.avatar_letter} seed={u.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{u.full_name}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{u.department}</Text>
              </View>
            </Pressable>
          ))}
          {!found.chats.length && !found.users.length ? <Empty icon="search" title="Ничего не найдено" /> : null}
        </ScrollView>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(x) => String(x.id)}
          renderItem={({ item }) => <ChatRow chat={item} onPress={() => openChat(item.id)} onLongPress={() => setMenuChat(item)} />}
          ListHeaderComponent={header}
          ListEmptyComponent={
            loading ? null : (
              <Empty
                icon={error ? 'cloud-offline-outline' : 'chatbubbles-outline'}
                title={error ? 'Не удалось загрузить чаты' : 'Чатов пока нет'}
                text={error || 'Найдите коллегу через поиск или во вкладке «Контакты».'}
              />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={loading && chats.length > 0}
              onRefresh={() => {
                loadChats();
                loadFolders();
              }}
              tintColor={c.accent}
            />
          }
          onEndReached={() => hasMore && typeof filter !== 'number' && loadChats(true)}
          onEndReachedThreshold={0.5}
        />
      )}

      <Sheet visible={!!menuChat} onClose={() => setMenuChat(null)} title={menuChat ? chatTitle(menuChat) : ''} actions={menuChat ? chatActions(menuChat) : []} />
      <Sheet
        visible={newMenu}
        onClose={() => setNewMenu(false)}
        title="Новый чат"
        actions={[
          { label: 'Написать коллеге', icon: 'person-add-outline', onPress: () => router.push('/(tabs)/contacts') },
          { label: 'Создать группу', icon: 'people-outline', onPress: () => router.push('/new-group') },
          { label: 'Избранное', icon: 'bookmark-outline', onPress: () => user && openDm(user.id) },
          { label: 'Папки чатов', icon: 'folder-outline', onPress: () => router.push('/folders') },
        ]}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 },
  brand: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  brandText: { marginLeft: 8, fontSize: 12, fontWeight: '700', letterSpacing: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginTop: 12 },
  title: { fontSize: 30, fontWeight: '800' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 16, marginBottom: 4, paddingHorizontal: 14, height: 44, borderRadius: 14 },
  section: { fontSize: 12, marginLeft: 16, marginTop: 16, marginBottom: 8 },
  pinCard: { width: 158, padding: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  pinBadge: { minWidth: 20, height: 20, borderRadius: 6, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  tabs: { paddingHorizontal: 12, marginTop: 12, gap: 4 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabCount: { borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
