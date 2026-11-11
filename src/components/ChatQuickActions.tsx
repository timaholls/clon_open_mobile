import { Ionicons } from '@expo/vector-icons';
import { router, useNavigation } from 'expo-router';
import { useRef, useState, type Ref } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { FocusMenu, MenuCard, MenuDivider, MenuItem, type Anchor } from '@/components/FocusMenu';
import type { IconName } from '@/components/ui';
import { api } from '@/lib/api';
import { getCached } from '@/lib/cache';
import { sendChatCommand } from '@/lib/chatCommands';
import { patchChat, removeChat, useChatsSelector } from '@/lib/chats';
import { go } from '@/lib/nav';
import { useColors } from '@/lib/theme';

export const AUTO_DELETE = [
  { key: 'never', label: 'Никогда' },
  { key: '1d', label: '1 день' },
  { key: '7d', label: '7 дней' },
  { key: '14d', label: '14 дней' },
  { key: '30d', label: '30 дней' },
];

type Tile = { key: string; icon: IconName; label: string; onPress: () => void };

function TileFace({ t }: { t: Pick<Tile, 'icon' | 'label'> }) {
  const c = useColors();
  return (
    <>
      <Ionicons name={t.icon} size={26} color={c.accent} />
      <Text style={[styles.label, { color: c.accent }]} numberOfLines={1}>
        {t.label}
      </Text>
    </>
  );
}

/** Ряд плиток под аватаром (как в профиле Telegram): иконка над подписью, цвет акцента.
 *  moreRef — на плитку «ещё»: под ней раскрывается меню. */
export function ActionTiles({ tiles, moreRef }: { tiles: Tile[]; moreRef?: Ref<View> }) {
  const c = useColors();
  return (
    <View style={styles.row}>
      {tiles.map((t) => (
        <Pressable
          key={t.key}
          ref={t.key === 'more' ? moreRef : undefined}
          onPress={t.onPress}
          accessibilityLabel={t.label}
          style={({ pressed }) => [styles.tile, { backgroundColor: c.surface, opacity: pressed ? 0.7 : 1 }]}
        >
          <TileFace t={t} />
        </Pressable>
      ))}
    </View>
  );
}

type ChatSnapshot = { chat?: { is_muted?: boolean; auto_delete_after?: string } };

/**
 * Профиль собеседника и экран группы: звонок, звук, поиск, ещё — то, что раньше было в шапке чата.
 * chatId — чат (у личного — dm_chat_id; нет его — переписки ещё не было: только звонок и «сообщение»).
 * userId — собеседник: по нему узнаём, что под профилем открыт этот же чат.
 * Действия над открытым чатом идут командами (lib/chatCommands) — экран чата под профилем их слушает.
 */
export function ChatQuickActions({
  chatId,
  userId,
  isGroup,
  onCall,
  onMessage,
}: {
  chatId: number | null;
  userId?: number;
  isGroup: boolean;
  onCall?: () => void;
  onMessage?: () => void;
}) {
  const c = useColors();
  const navigation = useNavigation();
  const listMuted = useChatsSelector((s) => (chatId ? s.chats.find((x) => x.id === chatId)?.is_muted : undefined));
  const snap = chatId ? getCached<ChatSnapshot>(`msg_${chatId}`)?.chat : undefined;
  const [mutedLocal, setMutedLocal] = useState<boolean | null>(null);
  const muted = mutedLocal ?? listMuted ?? snap?.is_muted ?? false;
  const [autoLocal, setAutoLocal] = useState<string | null>(null);
  const autoDelete = autoLocal ?? snap?.auto_delete_after ?? 'never';
  // «ещё» — меню под плиткой, как в Telegram: плитка в фокусе, остальное размыто; автоудаление —
  // подменю в той же карточке
  const moreRef = useRef<View>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [view, setView] = useState<'main' | 'auto'>('main');
  const openMore = () => moreRef.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  const closeMore = () => {
    setAnchor(null);
    setView('main');
  };
  // действие — после того как меню закрылось (iOS не покажет Alert поверх закрывающегося окна)
  const fromMenu = (fn: () => void) => () => {
    closeMore();
    setTimeout(fn, 250);
  };

  // под профилем — этот же чат: команду ему и назад, а не второй экран чата в стек
  const chatBelow = () => {
    const routes = navigation.getState()?.routes ?? [];
    const prev = routes[routes.length - 2];
    const pp = prev?.params as { id?: string; user?: string } | undefined;
    return prev?.name === 'chat/[id]' && (pp?.id === String(chatId) || (!!userId && pp?.user === String(userId)));
  };

  const toggleMute = () => {
    if (!chatId) return;
    api<{ is_muted: boolean }>(`/messenger/api/mute-chat/${chatId}/`, { json: { mute: !muted } })
      .then((r) => {
        setMutedLocal(r.is_muted);
        patchChat(chatId, { is_muted: r.is_muted });
        sendChatCommand({ chatId, type: 'muted', muted: r.is_muted });
      })
      .catch((e) => Alert.alert('Ошибка', e.message));
  };

  const search = () => {
    if (!chatId) return;
    if (chatBelow()) {
      sendChatCommand({ chatId, type: 'search' });
      navigation.goBack();
    } else go({ pathname: '/chat/[id]', params: { id: String(chatId), search: '1' } });
  };

  const clearHistory = () =>
    Alert.alert('Очистить историю?', 'Сообщения удалятся только у вас.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Очистить',
        style: 'destructive',
        onPress: () =>
          api(`/messenger/api/delete-chat-history/${chatId}/`, { method: 'POST' })
            .then(() => sendChatCommand({ chatId: chatId!, type: 'cleared' }))
            .catch((e) => Alert.alert('Ошибка', e.message)),
      },
    ]);

  const deleteChat = () =>
    Alert.alert('Удалить переписку?', 'Чат скроется у вас и вернётся с новым сообщением.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () =>
          api(`/messenger/api/delete-chat/${chatId}/`, { method: 'POST' })
            .then(() => {
              removeChat(chatId!);
              router.dismissTo('/'); // и профиль, и чат под ним — к списку
            })
            .catch((e) => Alert.alert('Ошибка', e.message)),
      },
    ]);

  const setAuto = (value: string) =>
    api(`/messenger/api/chat/${chatId}/auto-delete/`, { json: { auto_delete_after: value } })
      .then(() => {
        setAutoLocal(value);
        sendChatCommand({ chatId: chatId!, type: 'autoDelete', value });
      })
      .catch((e) => Alert.alert('Ошибка', e.message));

  const tiles: Tile[] = [
    ...(onMessage ? [{ key: 'msg', icon: 'chatbubble' as const, label: 'сообщение', onPress: onMessage }] : []),
    // одна кнопка — аудио; видео включают уже в звонке
    ...(onCall ? [{ key: 'call', icon: 'call' as const, label: 'звонок', onPress: onCall }] : []),
    ...(chatId
      ? [
          { key: 'mute', icon: (muted ? 'notifications-off' : 'notifications') as IconName, label: 'звук', onPress: toggleMute },
          { key: 'search', icon: 'search' as const, label: 'поиск', onPress: search },
          { key: 'more', icon: 'ellipsis-horizontal' as const, label: 'ещё', onPress: openMore },
        ]
      : []),
  ];

  return (
    <>
      <ActionTiles tiles={tiles} moreRef={moreRef} />
      <FocusMenu
        visible={!!anchor}
        onClose={closeMore}
        anchor={anchor}
        align="right"
        focused={
          anchor ? (
            <View style={[styles.tile, { flex: 0, width: anchor.width, height: anchor.height, backgroundColor: c.surface }]}>
              <TileFace t={{ icon: 'ellipsis-horizontal', label: 'ещё' }} />
            </View>
          ) : null
        }
        menu={
          view === 'auto' ? (
            <MenuCard width={280}>
              <MenuItem icon="arrow-back" label="Назад" onPress={() => setView('main')} />
              <MenuDivider />
              {AUTO_DELETE.map((o) => (
                <MenuItem
                  key={o.key}
                  icon={o.key === 'never' ? 'infinite-outline' : 'timer-outline'}
                  label={o.label}
                  onPress={fromMenu(() => setAuto(o.key))}
                  right={o.key === autoDelete ? <Ionicons name="checkmark" size={20} color={c.accent} /> : undefined}
                />
              ))}
            </MenuCard>
          ) : (
            <MenuCard width={280}>
              <MenuItem icon="color-palette-outline" label="Изменить обои" onPress={fromMenu(() => go('/appearance'))} />
              <MenuDivider />
              {/* в группе автоудаление — в настройках группы (там же «удалять у всех») */}
              {!isGroup ? (
                <MenuItem
                  icon="timer-outline"
                  label="Автоудаление"
                  onPress={() => setView('auto')}
                  right={<Text style={{ color: c.textMuted, fontSize: 15 }}>{AUTO_DELETE.find((o) => o.key === autoDelete)?.label.toLowerCase()}</Text>}
                />
              ) : null}
              <MenuItem icon="trash-bin-outline" label="Очистить историю" onPress={fromMenu(clearHistory)} />
              <MenuItem icon="close-circle-outline" label={isGroup ? 'Удалить чат' : 'Удалить переписку'} onPress={fromMenu(deleteChat)} />
            </MenuCard>
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, marginTop: 22 },
  tile: { flex: 1, height: 72, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: 6 },
  label: { fontSize: 13, fontWeight: '500' },
});
