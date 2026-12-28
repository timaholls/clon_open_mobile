import { useEffect, useState } from 'react';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchFolders, useChatActions } from '@/components/ChatActions';
import { ChatRow, closeOpenRow } from '@/components/ChatRow';
import { ChatView, type ChatParams } from '@/components/ChatView';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Empty, ErrorState, ScreenHeader } from '@/components/ui';
import { useCached } from '@/lib/cache';
import { sortChats } from '@/lib/chats';
import { useStableCallback } from '@/lib/hooks';
import { openChat } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';
import { fetchArchive } from '@/lib/prefetch';
import { socket } from '@/lib/ws';

/** Плавная перестановка строк списка чатов (Reanimated, по умолчанию учитывает «Уменьшение движения»). */
const ROW_MOVE = LinearTransition.duration(220);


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
            <Animated.FlatList
              // строки переезжают плавно (новое сообщение поднимает чат, удалили, убрали в архив), а не
              // перескакивают; при «Уменьшении движения» в системе — без анимации
              itemLayoutAnimation={ROW_MOVE}
              skipEnteringExitingAnimations
              windowSize={9}
              maxToRenderPerBatch={8}
              // начали листать — открытая свайпом строка закрывается (как в Telegram)
              onScrollBeginDrag={closeOpenRow}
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
