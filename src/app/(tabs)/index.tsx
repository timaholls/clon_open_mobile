import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchFolders, useChatActions } from '@/components/ChatActions';
import { ArchiveRow, ChatAvatar, ChatRow, chatTitle } from '@/components/ChatRow';
import { ChatView, type ChatParams } from '@/components/ChatView';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Avatar, Empty, ErrorState, IconButton, Sheet, type IconName } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCached } from '@/lib/cache';
import { loadChats, patchChat, removeChat, resortChats, sortChats, useChats } from '@/lib/chats';
import { tap, useStableCallback } from '@/lib/hooks';
import { openChat, openDm } from '@/lib/nav';
import { useOnline } from '@/lib/net';
import { useSettings, type ChatSort } from '@/lib/settings';
import { useColors } from '@/lib/theme';
import { shortWhen } from '@/lib/format';
import type { ChatItem, FoundMessage, UserShort } from '@/lib/types';
import { socket } from '@/lib/ws';

type Filter = 'all' | 'dm' | 'groups' | number; // number — id папки

const SORTS: { key: ChatSort; label: string; icon: IconName }[] = [
  { key: 'activity', label: 'По активности', icon: 'time-outline' },
  { key: 'unread', label: 'Сначала непрочитанные', icon: 'mail-unread-outline' },
  { key: 'name', label: 'По имени', icon: 'text-outline' },
];

export default function Chats() {
  const c = useColors();
  const { user } = useAuth();
  const { chats, total, loaded, loading, hasMore, error, archivedCount, archivedUnread } = useChats();
  const { chatSort, update: updateSettings } = useSettings();
  const [sortMenu, setSortMenu] = useState(false);
  const [picked, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ users: UserShort[]; chats: any[]; messages: FoundMessage[] } | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [online, setOnline] = useState(true);
  const [netDetail, setNetDetail] = useState('');
  // сети нет вовсе — плашка OfflineBanner; строка про сокет — только когда сеть есть, а сокет лежит
  const netUp = useOnline();
  // спиннер «потянуть» — только у обновления, начатого пальцем: фоновые загрузки идут молча
  const [pulling, setPulling] = useState(false);

  useEffect(
    () =>
      socket.subscribe((e) => {
        if (e.type !== '_status') return;
        setOnline(e.online);
        setNetDetail(e.detail || '');
      }),
    [],
  );

  const { data: folderList, reload: reloadFolders } = useCached('folders', fetchFolders, true);
  const folders = folderList ?? [];
  // открытую папку удалили на экране «Папки» — «Все», а не её чаты без выбранной вкладки
  const filter: Filter = typeof picked === 'number' && folderList && !folderList.some((f) => f.id === picked) ? 'all' : picked;
  // папки могли создать/переименовать на экране «Папки» — перечитываем при возврате
  useFocusEffect(
    useCallback(() => {
      reloadFolders();
    }, [reloadFolders]),
  );

  // Папка: состав — с сервера (в общем списке загружены не все чаты), а строки, что уже
  // есть в общем списке, берём оттуда — там живые счётчики и последние сообщения.
  // Ключ по папке: ответ для прошлой вкладки на экран не попадёт.
  const {
    data: folderChats,
    error: folderError,
    reload: reloadFolder,
    mutate: mutateFolder,
  } = useCached(
    typeof filter === 'number' ? `folder_${filter}` : null,
    () => api<{ chats: ChatItem[] }>(`/messenger/api/folders/${filter}/chats/`).then((r) => r.chats),
    true,
  );

  // Поиск людей и чатов — на сервере, от 2 символов.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFound(null);
    let live = true; // ответ на стёртый или старый запрос не показываем
    const t = setTimeout(() => {
      // сообщения прошлого запроса под новым не показываем (и не даём нажать), пока не придут свои
      setFound((f) => f && { ...f, messages: [] });
      // люди и чаты — сразу; сообщения по всем чатам — отдельным запросом, догоняют (старый сервер — пусто)
      api('/messenger/api/search-users/', { query: { q } })
        .then((r) => live && setFound((f) => ({ ...r, messages: f?.messages ?? [] })))
        .catch(() => live && setFound((f) => ({ users: [], chats: [], messages: f?.messages ?? [] })));
      api<{ messages: FoundMessage[] }>('/messenger/api/search-messages/', { query: { q, limit: 30 } })
        .then((r) => live && setFound((f) => ({ users: f?.users ?? [], chats: f?.chats ?? [], messages: r.messages ?? [] })))
        .catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  // Android «назад» сначала закрывает поиск. useFocusEffect, а не useEffect: под открытым чатом
  // вкладка остаётся смонтированной и иначе забирала бы «назад» у чата.
  const searching = !!query;
  useFocusEffect(
    useCallback(() => {
      if (!searching) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setQuery('');
        return true;
      });
      return () => sub.remove();
    }, [searching]),
  );

  // на широком экране (планшет, альбомная ориентация) чат открывается справа, а не отдельным экраном
  const { width } = useWindowDimensions();
  const split = width >= 768;
  const [pane, setPane] = useState<ChatParams | null>(null);
  const open = (id: number, msg?: number) => (split ? setPane({ id: String(id), msg: msg ? String(msg) : undefined }) : openChat(id, msg));
  const openUserChat = (userId: number) => (split ? setPane({ id: 'u', user: String(userId) }) : openDm(userId));
  const onOpenRow = useStableCallback((ch: ChatItem) => open(ch.id));
  const pinned = chats.filter((x) => x.is_pinned);
  const visible = useMemo(() => {
    if (filter === 'dm') return chats.filter((x) => !x.is_group);
    if (filter === 'groups') return chats.filter((x) => x.is_group);
    if (typeof filter === 'number') {
      const live = new Map(chats.map((x) => [x.id, x]));
      // сервер отдаёт папку в порядке добавления — сортируем как общий список (закреп, выбранный порядок)
      return sortChats((folderChats ?? []).map((x) => live.get(x.id) ?? x));
    }
    return chats;
  }, [chats, filter, folderChats]);

  // «Личные»/«Группы» фильтруют загруженные страницы. Страница без подходящих строк не меняет
  // длину списка, и onEndReached больше не придёт — догружаем сами, пока отфильтрованных не
  // станет больше, чем было при запросе. На ошибке стоп: повторит «потянуть».
  // ponytail: без групп в списке «Группы» пролистает все страницы; станет долго — scope=my_groups
  const typed = filter === 'dm' || filter === 'groups';
  const moreFrom = useRef(0);
  useEffect(() => {
    if (typed && hasMore && !loading && !error && visible.length <= moreFrom.current) loadChats(true);
  }, [typed, hasMore, loading, error, visible.length]);

  // Правим и общий список, и открытую папку: чата из папки может не быть в загруженных
  // страницах, тогда строка берётся из неё. В архив — только из общего списка: в папке чат остаётся.
  const patchBoth = (id: number, patch: Partial<ChatItem>) => {
    patchChat(id, patch);
    mutateFolder((f) => f?.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  };
  const actions = useChatActions({
    open,
    patch: patchBoth,
    drop: (id, deleted) => {
      removeChat(id);
      if (!deleted) return;
      mutateFolder((f) => f?.filter((x) => x.id !== id));
      reloadFolder();
    },
    folders,
    onFoldersChanged: reloadFolders,
  });

  const tabs: { key: Filter; label: string; count?: number }[] = [
    // всего на сервере, а не сколько страниц загружено
    { key: 'all', label: 'Все', count: total ?? undefined },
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
                onPress={() => open(ch.id)}
                onLongPress={() => {
                  tap();
                  actions.onMenu(ch);
                }}
                delayLongPress={300}
                style={({ pressed }) => [styles.pinCard, { backgroundColor: c.surface, borderColor: c.border }, pressed && { opacity: 0.7 }]}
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
              onPress={() => {
                moreFrom.current = 0; // пустой отфильтрованный список догрузит сам
                setFilter(t.key);
              }}
              onLongPress={
                typeof t.key === 'number'
                  ? () => {
                      tap();
                      router.navigate('/folders');
                    }
                  : undefined
              }
              style={({ pressed }) => [styles.tab, active && { borderBottomColor: c.accent }, pressed && { opacity: 0.7 }]}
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
      {filter === 'all' && archivedCount ? <ArchiveRow count={archivedCount} unread={archivedUnread} onPress={() => router.navigate('/archive')} /> : null}
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      {/* планшет: список слева, переписка справа; телефон — список во весь экран */}
      <View style={{ flex: 1, flexDirection: 'row' }}>
      <View style={split ? [styles.listCol, { borderRightColor: c.border }] : { flex: 1 }}>
      <View style={styles.top}>
        <View style={[styles.brand, { backgroundColor: c.accentFill }]}>
          <Ionicons name="chatbubbles" size={14} color="#fff" />
        </View>
        <Text style={[styles.brandText, { color: c.textMuted }]}>CHATCOM</Text>

        <Pressable style={{ marginLeft: 'auto' }} onPress={() => router.navigate('/(tabs)/settings')} accessibilityLabel="Профиль">
          <Avatar size={34} url={user?.avatar_url} letter={(user?.full_name || user?.username || '?')[0]} seed={user?.id} />
        </Pressable>
      </View>
      <OfflineBanner />
      {!online && netUp ? (
        <Text style={{ color: c.danger, fontSize: 12, marginHorizontal: 16, marginTop: 6 }} selectable>
          Нет соединения… {netDetail}
        </Text>
      ) : null}
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: c.text }]}>Сообщения</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <IconButton name="swap-vertical" size={44} label="Сортировка" onPress={() => setSortMenu(true)} />
          <IconButton name="create-outline" filled size={44} label="Новый чат" onPress={() => setNewMenu(true)} />
        </View>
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
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {found.chats.length ? <Text style={[styles.section, { color: c.textMuted }]}>Чаты</Text> : null}
          {found.chats.map((ch: any) => (
            <Pressable
              key={`c${ch.chat_id}`}
              style={({ pressed }) => [styles.foundRow, { opacity: pressed ? 0.6 : 1 }]}
              unstable_pressDelay={100}
              onPress={() => open(ch.chat_id)}
            >
              <Avatar size={44} url={ch.avatar_url} thumb={ch.avatar_thumb_url} letter={ch.avatar_letter} seed={ch.chat_id} icon={ch.is_self ? 'bookmark' : undefined} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{ch.title}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{ch.subtitle}</Text>
              </View>
            </Pressable>
          ))}
          {found.users.length ? <Text style={[styles.section, { color: c.textMuted }]}>Люди</Text> : null}
          {found.users.map((u) => (
            <Pressable
              key={`u${u.id}`}
              style={({ pressed }) => [styles.foundRow, { opacity: pressed ? 0.6 : 1 }]}
              unstable_pressDelay={100}
              onPress={() => openUserChat(u.id)}
            >
              <Avatar size={44} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.avatar_letter} seed={u.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{u.full_name}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{u.department}</Text>
              </View>
            </Pressable>
          ))}
          {found.messages.length ? <Text style={[styles.section, { color: c.textMuted }]}>Сообщения</Text> : null}
          {found.messages.map((m) => (
            <Pressable
              key={`m${m.id}`}
              style={({ pressed }) => [styles.foundRow, { opacity: pressed ? 0.7 : 1 }]}
              unstable_pressDelay={100}
              onPress={() => open(m.chat_id, m.id)}
            >
              <Avatar
                size={44}
                url={m.chat_other_user?.avatar_url}
                thumb={m.chat_other_user?.avatar_thumb_url}
                letter={(m.is_group ? m.chat_title : m.chat_other_user?.name)?.[0]}
                seed={m.chat_id}
              />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ color: c.text, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                    {m.is_group ? m.chat_title : m.chat_other_user?.name}
                  </Text>
                  <Text style={{ color: c.textMuted, fontSize: 12 }}>{shortWhen(m.created_at)}</Text>
                </View>
                <Text style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={2}>
                  {m.is_group && !m.is_own ? `${m.sender_name}: ` : m.is_own ? 'Вы: ' : ''}
                  {m.content || m.attachment?.name || 'Вложение'}
                </Text>
              </View>
            </Pressable>
          ))}
          {!found.chats.length && !found.users.length && !found.messages.length ? <Empty icon="search" title="Ничего не найдено" /> : null}
        </ScrollView>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(x) => String(x.id)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => <ChatRow chat={item} onOpen={onOpenRow} onMenu={actions.onMenu} onAction={actions.onRowAction} />}
          ListHeaderComponent={header}
          ListEmptyComponent={
            typeof filter === 'number' && !folderChats ? (
              folderError ? (
                <ErrorState text={folderError} onRetry={reloadFolder} />
              ) : (
                <ChatListSkeleton />
              )
            ) : typeof filter !== 'number' && error && (!chats.length || (typed && hasMore)) ? (
              <ErrorState text={error} onRetry={() => loadChats()} />
            ) : typeof filter !== 'number' && ((!chats.length && !loaded) || (typed && hasMore)) ? (
              <ChatListSkeleton />
            ) : (
              <Empty icon="chatbubbles-outline" title="Чатов пока нет" text="Найдите коллегу через поиск или во вкладке «Контакты»." />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={() => {
                setPulling(true);
                Promise.all([loadChats(), reloadFolders(), reloadFolder()]).finally(() => setPulling(false));
              }}
              tintColor={c.accent}
            />
          }
          onEndReached={() => {
            if (!hasMore || typeof filter === 'number') return;
            moreFrom.current = visible.length;
            loadChats(true);
          }}
          onEndReachedThreshold={0.5}
        />
      )}

      </View>
      {split ? (
        <View style={{ flex: 1 }}>
          {pane ? (
            <ChatView key={`${pane.id}:${pane.user ?? ''}`} params={pane} embedded onBack={() => setPane(null)} onOpenChat={setPane} />
          ) : (
            <Empty icon="chatbubbles-outline" title="Выберите чат" text="Переписка откроется здесь." />
          )}
        </View>
      ) : null}
      </View>

      {/* долгое нажатие — предпросмотр и действия; свайп «Ответить» — быстрый ответ */}
      {actions.ui}
      <Sheet
        visible={sortMenu}
        onClose={() => setSortMenu(false)}
        title="Сортировка"
        actions={SORTS.map((x) => ({
          label: x.label,
          icon: x.key === chatSort ? 'checkmark' : x.icon,
          onPress: () => {
            if (x.key === chatSort) return;
            updateSettings({ chatSort: x.key }); // сначала настройка: resortChats читает её
            resortChats();
          },
        }))}
      />
      <Sheet
        visible={newMenu}
        onClose={() => setNewMenu(false)}
        title="Новый чат"
        actions={[
          { label: 'Написать коллеге', icon: 'person-add-outline', onPress: () => router.navigate('/(tabs)/contacts') },
          { label: 'Создать группу', icon: 'people-outline', onPress: () => router.navigate('/new-group') },
          { label: 'Избранное', icon: 'bookmark-outline', onPress: () => user && openDm(user.id) },
          { label: 'Папки чатов', icon: 'folder-outline', onPress: () => router.navigate('/folders') },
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
  listCol: { width: 360, borderRightWidth: StyleSheet.hairlineWidth },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
