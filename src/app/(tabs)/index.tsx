import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useIsFocused, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { LinearTransition, ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Press, RowPress } from '@/components/Press';
import { fetchFolders, useChatActions } from '@/components/ChatActions';
import { ArchiveRow, ChatRow, closeOpenRow, LinesRow } from '@/components/ChatRow';
import { EmojiInline } from '@/components/Emoji';
import { ChatView, type ChatParams } from '@/components/ChatView';
import { useTabBarSpace } from '@/components/GlassTabBar';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Avatar, Empty, ErrorState, IconButton, SearchField, Sheet, useReveal } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCached } from '@/lib/cache';
import { loadChats, patchChat, releaseSticky, removeChat, sortChats, useChats } from '@/lib/chats';
import { tap } from '@/lib/haptics';
import { useStableCallback } from '@/lib/hooks';
import { openLine, useLines, type FoundLines, type LineAddress } from '@/lib/lines';
import { useLowMotion } from '@/lib/motion';
import { openChat, openDm } from '@/lib/nav';
import { fetchFolderChats, preloadTabs } from '@/lib/prefetch';
import { useNotices } from '@/lib/notices';
import { useOnline } from '@/lib/net';
import { useColors } from '@/lib/theme';
import { shortWhen } from '@/lib/format';
import type { ChatItem, FoundMessage, UserShort } from '@/lib/types';
import { socket } from '@/lib/ws';

/** Плавная перестановка строк списка чатов (Reanimated, по умолчанию учитывает «Уменьшение движения»). */
const ROW_MOVE = LinearTransition.duration(220);

type Filter = 'all' | 'dm' | 'groups' | number; // number — id папки


export default function Chats() {
  const c = useColors();
  const navigation = useNavigation();
  // остальные вкладки — заранее, в фоне: первое нажатие на них не ждёт создания экрана
  useEffect(() => {
    preloadTabs(navigation as unknown as Parameters<typeof preloadTabs>[0]);
  }, [navigation]);
  const { user } = useAuth();
  const still = useLowMotion();
  const barSpace = useTabBarSpace(); // списки прокручиваются из-под плавающей панели вкладок
  const { chats, total, loaded, loading, hasMore, error, archivedCount, archivedUnread } = useChats(!useIsFocused());
  const reveal = useReveal(chats.length > 0 || loaded); // первый запуск: скелетон → список мягко
  const [picked, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ users: UserShort[]; chats: any[]; messages: FoundMessage[]; lines?: FoundLines[] } | null>(null);
  const lines = useLines();
  const notices = useNotices();
  const [newMenu, setNewMenu] = useState(false);
  const [online, setOnline] = useState(true);
  const [netDetail, setNetDetail] = useState('');
  // сети нет вовсе — плашка OfflineBanner; строка про сокет — только когда сеть есть, а сокет лежит
  const netUp = useOnline();
  // спиннер «потянуть» — только у обновления, начатого пальцем: фоновые загрузки идут молча
  const [pulling, setPulling] = useState(false);

  // «Нет соединения» — только если сокет лежит дольше 3 с: при каждом возврате из фона он
  // переподключается за секунду, и строка мелькала, сдвигая весь список вниз и обратно
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = socket.subscribe((e) => {
      if (e.type !== '_status') return;
      clearTimeout(t);
      setNetDetail(e.detail || '');
      if (e.online) setOnline(true);
      else t = setTimeout(() => setOnline(false), 3000);
    });
    return () => {
      clearTimeout(t);
      unsub();
    };
  }, []);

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
    () => fetchFolderChats(filter as number),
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
        .then((r) => live && setFound((f) => ({ users: f?.users ?? [], chats: f?.chats ?? [], lines: f?.lines, messages: r.messages ?? [] })))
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
  /** Написать в подразделение: обращение уже есть — открыть, нет — экран первого сообщения. */
  const writeToLine = (a: LineAddress) =>
    openLine(a)
      .then((r) => {
        if (r.chat_id) open(r.chat_id);
        else router.navigate({ pathname: '/line', params: { sub: String(a.subdivision), dept: a.department ? String(a.department) : '', shared: a.shared ? '1' : '', title: r.title } });
      })
      .catch((e: any) => Alert.alert('Не открылось', e.message));
  const visible = useMemo(() => {
    if (filter === 'dm') return chats.filter((x) => !x.is_group);
    if (filter === 'groups') return chats.filter((x) => x.is_group);
    if (typeof filter === 'number') {
      const live = new Map(chats.map((x) => [x.id, x]));
      // сервер отдаёт папку в порядке добавления — сортируем как общий список (закреп, непрочитанные)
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {tabs.map((t) => {
          const active = t.key === filter;
          return (
            <Press
              key={String(t.key)}
              haptic={active ? 'none' : 'tick'}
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
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              // фильтры — «таблетки»: активная залита акцентом
              style={styles.tab}
            >
              {/* цвет перетекает, а не переключается */}
              <Animated.View style={[StyleSheet.absoluteFill, styles.tabFill, { backgroundColor: active ? c.accentFill : c.surface, transitionProperty: 'backgroundColor', transitionDuration: still ? 0 : 180 }]} />
              <Text style={{ color: active ? c.onAccent : c.text, fontWeight: '600', fontSize: 14 }}>{t.label}</Text>
              {t.count ? (
                <View style={[styles.tabCount, { backgroundColor: active ? 'rgba(255,255,255,0.22)' : c.surface2 }]}>
                  <Text style={{ color: active ? c.onAccent : c.textMuted, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{t.count}</Text>
                </View>
              ) : null}
            </Press>
          );
        })}
      </ScrollView>
      {filter === 'all' && lines.lines.length ? (
        <LinesRow threads={lines.lines.reduce((n, l) => n + l.threads.length, 0)} waiting={lines.waiting} onPress={() => router.navigate('/lines')} />
      ) : null}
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

        {/* «Новый чат» — на месте своего аватара; профиль и так во вкладке «Настройки» */}
        <View style={{ marginLeft: 'auto', flexDirection: 'row', gap: 10 }}>
          {notices.available ? (
            <View>
              <IconButton name="notifications-outline" size={40} label={notices.unread ? `Уведомления, новых ${notices.unread}` : 'Уведомления'} onPress={() => router.navigate('/notices')} />
              {notices.unread ? (
                <Animated.View key={notices.unread} entering={ZoomIn.springify().damping(12).stiffness(300)} pointerEvents="none" style={[styles.bell, { backgroundColor: c.danger, borderColor: c.bg }]}>
                  <Text style={styles.bellText}>{notices.unread > 99 ? '99+' : notices.unread}</Text>
                </Animated.View>
              ) : null}
            </View>
          ) : null}
          <IconButton name="create-outline" filled size={40} label="Новый чат" onPress={() => setNewMenu(true)} />
        </View>
      </View>
      <OfflineBanner />
      {!online && netUp ? (
        <Text style={{ color: c.danger, fontSize: 12, marginHorizontal: 16, marginTop: 6 }} selectable>
          Нет соединения… {netDetail}
        </Text>
      ) : null}
      <SearchField value={query} onChange={setQuery} placeholder="Поиск людей, чатов и сообщений" style={{ marginTop: 12, marginBottom: 4 }} />

      {found ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: barSpace }}>
          {found.chats.length ? <Text style={[styles.section, { color: c.textMuted }]}>Чаты</Text> : null}
          {found.chats.map((ch: any) => (
            <RowPress
              key={`c${ch.chat_id}`}
              style={styles.foundRow}
              onPress={() => open(ch.chat_id)}
            >
              <Avatar size={44} url={ch.avatar_url} thumb={ch.avatar_thumb_url} letter={ch.avatar_letter} seed={ch.chat_id} icon={ch.is_self ? 'bookmark' : undefined} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{ch.title}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{ch.subtitle}</Text>
              </View>
            </RowPress>
          ))}
          {found.users.length ? <Text style={[styles.section, { color: c.textMuted }]}>Люди</Text> : null}
          {found.users.map((u) => (
            <RowPress
              key={`u${u.id}`}
              style={styles.foundRow}
              onPress={() => openUserChat(u.id)}
            >
              <Avatar size={44} url={u.avatar_url} thumb={u.avatar_thumb_url} letter={u.avatar_letter} seed={u.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{u.full_name}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{u.department}</Text>
              </View>
            </RowPress>
          ))}
          {found.lines?.length ? <Text style={[styles.section, { color: c.textMuted }]}>Подразделения</Text> : null}
          {found.lines?.flatMap((s) => [
            ...(s.shared_chat ? [{ key: `s${s.subdivision.id}`, title: `${s.subdivision.name} · общая беседа`, sub: 'Все сотрудники подразделения', to: { subdivision: s.subdivision.id, shared: true } as LineAddress }] : []),
            ...s.lines.map((l) => ({
              key: `l${s.subdivision.id}_${l.department?.id ?? 0}`,
              title: l.department ? `${s.subdivision.name} · ${l.department.name}` : s.subdivision.name,
              sub: l.mine ? 'Вы сейчас на этой линии' : l.on_shift ? `На смене: ${l.on_shift}` : 'Сейчас на смене никого — ответят позже',
              to: { subdivision: s.subdivision.id, department: l.department?.id } as LineAddress,
            })),
          ]).map((x) => (
            <RowPress key={x.key} style={styles.foundRow} onPress={() => writeToLine(x.to)}>
              <Avatar size={44} icon="storefront" />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{x.title}</Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>{x.sub}</Text>
              </View>
            </RowPress>
          ))}
          {found.messages.length ? <Text style={[styles.section, { color: c.textMuted }]}>Сообщения</Text> : null}
          {found.messages.map((m) => (
            <RowPress
              key={`m${m.id}`}
              style={styles.foundRow}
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
                  <EmojiInline text={m.content.slice(0, 200) || m.attachment?.name || 'Вложение'} />
                </Text>
              </View>
            </RowPress>
          ))}
          {!found.chats.length && !found.users.length && !found.messages.length && !found.lines?.length ? <Empty icon="search" title="Ничего не найдено" /> : null}
        </ScrollView>
      ) : (
        <Animated.FlatList
          // строки переезжают плавно (новое сообщение поднимает чат, удалили, убрали в архив), а не
          // перескакивают; при «Уменьшении движения» в системе — без анимации
          itemLayoutAnimation={ROW_MOVE}
          style={reveal}
          skipEnteringExitingAnimations
          // по умолчанию держится 21 экран строк, у каждой жест и анимации; 9 хватает на быстрый скролл
          windowSize={9}
          maxToRenderPerBatch={8}
          // начали листать — открытая свайпом строка закрывается (как в Telegram)
          onScrollBeginDrag={closeOpenRow}
          data={visible}
          contentContainerStyle={{ paddingBottom: barSpace }}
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
                releaseSticky(); // обновили жестом — прочитанные встают на свои места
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
        <View style={{ flex: 1, paddingBottom: barSpace }}>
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
  section: { fontSize: 12, marginLeft: 16, marginTop: 16, marginBottom: 8 },
  tabs: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 8 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 17 },
  tabFill: { borderRadius: 17 },
  tabCount: { borderRadius: 9, minWidth: 18, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1 },
  bell: { position: 'absolute', top: -4, right: -6, minWidth: 20, height: 20, borderRadius: 10, borderWidth: 2, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  bellText: { color: '#fff', fontSize: 10.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  listCol: { width: 360, borderRightWidth: StyleSheet.hairlineWidth },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
