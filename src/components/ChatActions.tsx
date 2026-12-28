import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { ChatPreview } from '@/components/ChatPreview';
import type { RowAction } from '@/components/ChatRow';
import { FocusMenu, MenuCard, MenuDivider, MenuItem } from '@/components/FocusMenu';
import { QuickReply } from '@/components/QuickReply';
import { api } from '@/lib/api';
import { loadChats } from '@/lib/chats';
import { tick } from '@/lib/haptics';
import { useStableCallback } from '@/lib/hooks';
import type { ChatItem, Folder } from '@/lib/types';

export const fetchFolders = () => api<{ folders: Folder[] }>('/messenger/api/folders/').then((r) => r.folders);

type Opts = {
  open: (id: number) => void;
  /** правка строки в списке экрана */
  patch: (id: number, p: Partial<ChatItem>) => void;
  /** строка ушла из списка экрана: deleted — удалили, иначе перенесли в архив / из архива */
  drop: (id: number, deleted: boolean) => void;
  /** экран «Архив»: «Из архива» вместо «В архив» */
  archived?: boolean;
  folders: Folder[];
  onFoldersChanged: () => void;
};

/**
 * Действия с чатом в списке — общие для свайпа, меню по долгому нажатию (предпросмотр, фон
 * размыт) и быстрого ответа. Один код у «Чатов» и «Архива». ui — окна, их ставят в экран.
 */
export function useChatActions(o: Opts) {
  const [menuChat, setMenuChat] = useState<ChatItem | null>(null);
  const [view, setView] = useState<'actions' | 'folders'>('actions');
  const [replyChat, setReplyChat] = useState<ChatItem | null>(null);

  const togglePin = (ch: ChatItem) =>
    api(`/messenger/api/chat/${ch.id}/pin/`, { method: 'POST' })
      .then((r) => o.patch(ch.id, { is_pinned: r.is_pinned }))
      .catch((e) => Alert.alert('Ошибка', e.message));
  const toggleMute = (ch: ChatItem) =>
    api(`/messenger/api/mute-chat/${ch.id}/`, { json: { mute: !ch.is_muted } })
      .then((r) => o.patch(ch.id, { is_muted: r.is_muted }))
      .catch((e) => Alert.alert('Ошибка', e.message));
  const markRead = (ch: ChatItem) =>
    api(`/messenger/api/mark-messages-read/${ch.id}/`, { method: 'POST' })
      .then(() => o.patch(ch.id, { unread_count: 0 }))
      .catch(() => {});
  // строка уходит сразу; место чата в общем списке и счётчики строки «Архив» — с сервера
  const toggleArchive = (ch: ChatItem) =>
    // в папке бывают и архивные чаты: состояние — из самой строки, экран лишь значение по умолчанию
    api(`/messenger/api/chat/${ch.id}/archive/`, { json: { archived: !(ch.is_archived ?? o.archived) } })
      .then(() => {
        o.drop(ch.id, false);
        loadChats();
      })
      .catch((e) => Alert.alert('Ошибка', e.message));
  const askDelete = (ch: ChatItem) =>
    Alert.alert('Удалить чат?', 'Чат скроется у вас и вернётся, когда придёт новое сообщение.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () =>
          api(`/messenger/api/delete-chat/${ch.id}/`, { method: 'POST' })
            .then(() => {
              tick();
              o.drop(ch.id, true);
              if (o.archived) loadChats(); // счётчик строки «Архив»
            })
            .catch((e) => Alert.alert('Ошибка', e.message)),
      },
    ]);
  const addToFolder = (ch: ChatItem, folderId: number) =>
    api(`/messenger/api/folders/${folderId}/add-chat/`, { json: { chat_id: ch.id } })
      .then(() => o.onFoldersChanged())
      .catch((e) => Alert.alert('Не добавлено', e.message));

  const onRowAction = useStableCallback((ch: ChatItem, a: RowAction) => {
    tick(); // действие свайпом — лёгкий щелчок под пальцем
    if (a === 'read') markRead(ch);
    else if (a === 'pin') togglePin(ch);
    else if (a === 'mute') toggleMute(ch);
    else if (a === 'archive') toggleArchive(ch);
    else if (a === 'reply') setReplyChat(ch);
    else askDelete(ch);
  });

  const closePreview = () => {
    setMenuChat(null);
    setView('actions');
  };
  // действие из меню — после того как оно закрылось (iOS не покажет Alert/окно поверх закрывающегося)
  const fromPreview = (fn: () => void) => () => {
    closePreview();
    setTimeout(fn, 250);
  };

  const ch = menuChat;
  const ui = (
    <>
      <FocusMenu
        visible={!!ch}
        onClose={closePreview}
        focused={ch ? <ChatPreview chat={ch} onOpen={fromPreview(() => o.open(ch.id))} /> : null}
        menu={
          ch ? (
            view === 'folders' ? (
              <MenuCard>
                <MenuItem icon="arrow-back" label="Назад" onPress={() => setView('actions')} />
                <MenuDivider />
                {o.folders.length ? (
                  o.folders.map((f) => <MenuItem key={f.id} icon="folder-outline" label={f.name} onPress={fromPreview(() => addToFolder(ch, f.id))} />)
                ) : (
                  <MenuItem icon="add" label="Создать папку" onPress={fromPreview(() => router.navigate('/folders'))} />
                )}
              </MenuCard>
            ) : (
              <MenuCard>
                <MenuItem icon="enter-outline" label="Добавить в папку" onPress={() => setView('folders')} />
                <MenuDivider thick />
                <MenuItem icon="arrow-undo-outline" label="Ответить" onPress={fromPreview(() => setReplyChat(ch))} />
                {ch.unread_count ? <MenuItem icon="checkmark-done-outline" label="Пометить как прочитанное" onPress={fromPreview(() => markRead(ch))} /> : null}
                <MenuItem icon="pin-outline" label={ch.is_pinned ? 'Открепить' : 'Закрепить'} onPress={fromPreview(() => togglePin(ch))} />
                <MenuItem
                  icon={ch.is_muted ? 'notifications-outline' : 'notifications-off-outline'}
                  label={ch.is_muted ? 'Включить уведомления' : 'Выключить уведомления'}
                  onPress={fromPreview(() => toggleMute(ch))}
                />
                <MenuItem icon="archive-outline" label={(ch.is_archived ?? o.archived) ? 'Вернуть из архива' : 'В архив'} onPress={fromPreview(() => toggleArchive(ch))} />
                <MenuItem icon="trash-outline" label="Удалить" danger onPress={fromPreview(() => askDelete(ch))} />
              </MenuCard>
            )
          ) : null
        }
      />
      <QuickReply
        chat={replyChat}
        onClose={() => setReplyChat(null)}
        onOpen={(c) => {
          setReplyChat(null);
          o.open(c.id);
        }}
        onSent={(c) => c.unread_count && markRead(c)}
      />
    </>
  );

  return { onMenu: setMenuChat, onRowAction, ui };
}
