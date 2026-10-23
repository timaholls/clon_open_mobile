import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchFolders, useChatActions } from '@/components/ChatActions';
import { ChatRow } from '@/components/ChatRow';
import { ChatView, type ChatParams } from '@/components/ChatView';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Empty, ErrorState, ScreenHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { sortChats } from '@/lib/chats';
import { useStableCallback } from '@/lib/hooks';
import { openChat } from '@/lib/nav';
import { getSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';
import { socket } from '@/lib/ws';

// ponytail: архив — одним запросом (limit=0 — все чаты); станет большим — страницы, как в общем списке
const fetchArchive = () =>
  api<{ chats: ChatItem[] }>('/messenger/api/user-chats/', {
    query: { archived: 'only', limit: 0, nocache: 1, sort: getSettings().chatSort },
  }).then((r) => r.chats);

/** Архив чатов (как в Telegram): те же строки и действия, что в списке, только «Из архива». */
export default function Archive() {
  const c = useColors();
  const { data, error, reload, mutate } = useCached('archive', fetchArchive, true);
  const { data: folders, reload: reloadFolders } = useCached('folders', fetchFolders, true);
  const [pulling, setPulling] = useState(false);

  // планшет: список слева, переписка справа — как на вкладке «Чаты»
  const { width } = useWindowDimensions();
  const split = width >= 768;
  const [pane, setPane] = useState<ChatParams | null>(null);
  const open = (id: number) => (split ? setPane({ id: String(id) }) : openChat(id));
  const onOpenRow = useStableCallback((ch: ChatItem) => open(ch.id));

  const actions = useChatActions({
    open,
    archived: true,
    patch: (id, p) => mutate((l) => l && sortChats(l.map((x) => (x.id === id ? { ...x, ...p } : x)))),
    drop: (id) => mutate((l) => l?.filter((x) => x.id !== id)),
    folders: folders ?? [],
    onFoldersChanged: reloadFolders,
  });

  // Входящее достаёт чат из архива (если у него есть звук), прочтение гасит счётчик — перечитываем,
  // когда событие про чат из этого списка; resync — после обрыва сокета события могли потеряться.
  const onEvent = useStableCallback((e: any) => {
    const id = Number(e.chat_id ?? e.message?.chat_id);
    if (e.type === 'resync' || (['new_message', 'message_notification', 'message_read'].includes(e.type) && data?.some((x) => x.id === id))) reload();
  });
  useEffect(() => socket.subscribe(onEvent), [onEvent]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={split ? [styles.listCol, { borderRightColor: c.border }] : { flex: 1 }}>
          <ScreenHeader title="Архив" />
          <OfflineBanner />
          {!data ? (
            error ? (
              <ErrorState text={error} onRetry={reload} />
            ) : (
              <ChatListSkeleton />
            )
          ) : (
            <FlatList
              data={data}
              keyExtractor={(x) => String(x.id)}
              renderItem={({ item }) => <ChatRow chat={item} archived onOpen={onOpenRow} onMenu={actions.onMenu} onAction={actions.onRowAction} />}
              ListEmptyComponent={
                <Empty
                  icon="archive-outline"
                  title="Архив пуст"
                  text="Уберите сюда чат свайпом или из меню. Новое сообщение вернёт его в список, если у чата включён звук."
                />
              }
              refreshControl={
                <RefreshControl
                  refreshing={pulling}
                  onRefresh={() => {
                    setPulling(true);
                    reload().finally(() => setPulling(false));
                  }}
                  tintColor={c.accent}
                />
              }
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
      {actions.ui}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  listCol: { width: 360, borderRightWidth: StyleSheet.hairlineWidth },
});
