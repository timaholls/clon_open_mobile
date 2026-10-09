import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatPicker } from '@/components/ChatPicker';
import { Composer, type PickedFile } from '@/components/Composer';
import { DaySeparator, MessageBubble } from '@/components/MessageBubble';
import { ImageViewer, VideoModal, shareAttachment } from '@/components/media';
import { Avatar, Empty, IconButton, Loading, Sheet, type SheetAction } from '@/components/ui';
import { absUrl, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { patchChat, removeChat, setChatsViewing, useChats } from '@/lib/chats';
import { dayLabel, presence, sameDay } from '@/lib/format';
import { forwardText, forwardsFile, sendMessage, targetOfChat, type Target } from '@/lib/messages';
import { openUser } from '@/lib/nav';
import { setViewingChat } from '@/lib/push';
import { useColors } from '@/lib/theme';
import type { ChatInfo, Message } from '@/lib/types';
import { socket } from '@/lib/ws';

const PAGE = 40;
const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '👌'];

/** Временный id оптимистичного пузыря — отрицательный, с серверными не пересечётся. */
const tempId = () => -Date.now() - Math.random();
/** «Удалить у всех» сервер разрешает только в течение часа. */
const sentWithinHour = (m: Message) => Date.now() - new Date(m.created_at).getTime() < 3600_000;

type Row = { kind: 'msg'; m: Message; showSender: boolean } | { kind: 'day'; key: string; label: string };

export default function ChatScreen() {
  const params = useLocalSearchParams<{ id: string; user?: string }>();
  const c = useColors();
  const { user: me } = useAuth();
  const myId = me!.id;
  const { chats } = useChats();

  const [chat, setChat] = useState<ChatInfo | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [menuMsg, setMenuMsg] = useState<Message | null>(null);
  const [headerMenu, setHeaderMenu] = useState(false);
  const [typing, setTyping] = useState('');
  const [image, setImage] = useState<Message | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [search, setSearch] = useState<{ q: string; results: Message[]; busy: boolean } | null>(null);

  const listRef = useRef<FlatList<Row>>(null);
  const isFocused = useIsFocused();
  const focusedRef = useRef(isFocused);
  useEffect(() => {
    focusedRef.current = isFocused;
  }, [isFocused]);
  const msgsRef = useRef<Message[]>([]);
  useEffect(() => {
    msgsRef.current = messages;
  }, [messages]);
  const chatId = chat?.id ?? (params.id !== 'u' ? Number(params.id) : 0);
  const listItem = chats.find((x) => x.id === chatId);
  const muted = chat?.is_muted ?? listItem?.is_muted ?? false;

  const normalize = useCallback(
    (m: Message): Message => {
      const own = m.sender_id === myId;
      // события сокета посчитаны для отправителя — у получателя is_own/is_read свои
      return own === m.is_own ? m : { ...m, is_own: own, is_read: own ? m.is_read : true };
    },
    [myId],
  );

  const upsert = useCallback(
    (incoming: Message[], replaceAll = false) => {
      setMessages((prev) => {
        const map = new Map((replaceAll ? prev.filter((x) => x.pending) : prev).map((x) => [x.id, x]));
        incoming.forEach((m) => map.set(m.id, normalize(m)));
        return [...map.values()].sort((a, b) => (a.pending === b.pending ? a.id - b.id : a.pending ? 1 : -1));
      });
    },
    [normalize],
  );

  // ---------- загрузка ----------
  const load = useCallback(async () => {
    setError('');
    try {
      const r = params.user
        ? await api(`/messenger/api/chat-data/${params.user}/`, { query: { per_page: PAGE } })
        : await api(`/messenger/api/chat-data-by-id/${params.id}/`, { query: { per_page: PAGE } });
      const { messages: list, ...info } = r.chat;
      setChat(info);
      setMessages(list.map(normalize));
      setHasMore(r.pagination.has_more);
    } catch (e: any) {
      setError(e.message || 'Не удалось открыть чат');
    }
  }, [params.id, params.user, normalize]);

  useEffect(() => {
    load();
  }, [load]);

  /** Догрузка свежей страницы (возврат в приложение, переподключение сокета). */
  const resync = useCallback(async () => {
    if (!chatId) return;
    try {
      const r = await api<{ messages: Message[]; has_more: boolean }>(`/messenger/api/chat-messages/${chatId}/`, { query: { per_page: PAGE } });
      const known = new Set(msgsRef.current.map((m) => m.id));
      // нет пересечения — пропущено больше страницы: дыру в истории не оставляем
      const gap = msgsRef.current.some((m) => !m.pending) && !r.messages.some((m) => known.has(m.id));
      upsert(r.messages, gap);
      if (gap) setHasMore(r.has_more);
    } catch {}
  }, [chatId, upsert]);

  // Через рефы, а не состояние: jumpTo зовёт это в цикле из одного и того же рендера,
  // и с замыканием каждый круг просил бы ту же страницу.
  const hasMoreRef = useRef(false);
  const olderBusy = useRef(false);
  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  const loadOlder = async () => {
    const oldest = msgsRef.current.find((m) => !m.pending);
    if (!hasMoreRef.current || olderBusy.current || !oldest) return false;
    olderBusy.current = true;
    setLoadingOlder(true);
    try {
      const r = await api(`/messenger/api/load-older-messages/${chatId}/`, { query: { before_message_id: oldest.id, per_page: PAGE } });
      // рефы — сразу, не дожидаясь рендера: следующий круг jumpTo пойдёт дальше
      const known = new Set(msgsRef.current.map((m) => m.id));
      msgsRef.current = [...r.messages.filter((m: Message) => !known.has(m.id)), ...msgsRef.current];
      hasMoreRef.current = r.has_more;
      upsert(r.messages);
      setHasMore(r.has_more);
      return r.messages.length > 0;
    } catch {
      return false;
    } finally {
      olderBusy.current = false;
      setLoadingOlder(false);
    }
  };

  // ---------- присутствие в чате ----------
  useFocusEffect(
    useCallback(() => {
      if (!chatId) return;
      socket.joinChat(chatId); // сервер заодно отметит прочитанным
      if (!socket.isOpen()) api(`/messenger/api/mark-messages-read/${chatId}/`, { method: 'POST' }).catch(() => {});
      patchChat(chatId, { unread_count: 0 });
      setChatsViewing(chatId);
      setViewingChat(chatId);
      return () => {
        socket.leaveChat(chatId);
        setChatsViewing(null);
        setViewingChat(null);
      };
    }, [chatId]),
  );

  // ---------- события сокета ----------
  useEffect(() => {
    if (!chatId) return;
    let typingTimer: ReturnType<typeof setTimeout>;
    const unsub = socket.subscribe((e) => {
      if (e.type === 'resync') return void resync();
      if (e.type === 'group_chat_destroyed' && e.chat_id === chatId) {
        // экран группы закроет себя сам; тут реагируем, только если чат сейчас на экране
        if (focusedRef.current) {
          Alert.alert('Группа удалена', 'Создатель удалил эту группу.');
          router.dismissTo('/');
        }
        return;
      }
      if (e.type === 'group_info_updated' && e.chat_id === chatId) {
        setChat((x) => x && { ...x, title: e.title });
        return;
      }
      const eChat = e.chat_id ?? e.message?.chat_id;
      if (Number(eChat) !== chatId) return;
      switch (e.type) {
        case 'new_message':
          upsert([e.message]);
          if (e.message.sender_id !== myId) setTyping('');
          break;
        case 'message_edited':
          setMessages((p) => p.map((m) => (m.id === e.message_id ? { ...m, content: e.content, edited_at: e.edited_at } : m)));
          break;
        case 'message_revoked':
          setMessages((p) =>
            p.map((m) =>
              m.id === e.message_id ? { ...m, is_revoked: true, content: '', attachment: null, has_attachment: false, reply_to: null, reactions: [] } : m,
            ),
          );
          break;
        case 'messages_timed_out':
          setMessages((p) => p.filter((m) => !e.message_ids.includes(m.id)));
          break;
        case 'message_reactions_updated':
          setMessages((p) =>
            p.map((m) =>
              m.id === e.message_id
                ? { ...m, reactions: e.reactions.map((r: any) => ({ emoji: r.emoji, count: r.count, includes_me: r.reacted_user_ids.includes(myId) })) }
                : m,
            ),
          );
          break;
        case 'typing':
          if (e.user_id === myId) break;
          clearTimeout(typingTimer);
          setTyping(e.typing ? e.user_name || 'Собеседник' : '');
          if (e.typing) typingTimer = setTimeout(() => setTyping(''), 5000);
          break;
        case 'message_read':
          if (e.message_id) setMessages((p) => p.map((m) => (m.id === e.message_id ? { ...m, is_read: true } : m)));
          else if (e.user_id && e.user_id !== myId) {
            if (chat?.is_group) {
              // в группе «прочитано» = прочитали все — точное состояние знает сервер
              api(`/messenger/api/group-own-read-state/${chatId}/`)
                .then((r) => setMessages((p) => p.map((m) => (m.is_own && m.id in r.statuses ? { ...m, is_read: r.statuses[m.id] } : m))))
                .catch(() => {});
            } else setMessages((p) => p.map((m) => (m.is_own ? { ...m, is_read: true } : m)));
          }
          break;
      }
    });
    return () => {
      unsub();
      clearTimeout(typingTimer);
    };
  }, [chatId, chat?.is_group, myId, upsert, resync]);

  // ---------- отправка ----------
  const target: Target | null = chat
    ? { chatId: chat.id, isGroup: chat.is_group, receiverId: chat.is_group ? undefined : chat.other_user?.is_self ? myId : chat.other_user?.id }
    : null;

  const lastTypingSent = useRef(0);
  const onTyping = () => {
    if (!chatId || Date.now() - lastTypingSent.current < 3000) return;
    lastTypingSent.current = Date.now();
    socket.send({ type: 'typing', chat_id: chatId, typing: true });
  };

  const makePending = (content: string, file?: PickedFile): Message => ({
    id: tempId(),
    content,
    sender_id: myId,
    sender_name: me!.full_name || me!.username,
    created_at: new Date().toISOString(),
    edited_at: null,
    is_own: true,
    is_read: false,
    has_attachment: !!file,
    attachment: file
      ? { url: file.uri, name: file.name, type: file.mimeType.startsWith('image/') ? 'image' : file.mimeType.startsWith('video/') ? 'video' : file.mimeType.startsWith('audio/') ? 'audio' : 'document' }
      : null,
    reply_to: replyTo ? { id: replyTo.id, sender_name: replyTo.sender_name, content: replyTo.content || 'Вложение' } : null,
    is_revoked: false,
    reactions: [],
    pending: true,
  });

  /** Отправка с оптимистичным пузырём; при ошибке — пузырь убираем и честно говорим. */
  const deliver = async (pending: Message, run: () => Promise<Message>, onFail?: () => void) => {
    setMessages((p) => [...p, pending]);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    try {
      const m = await run();
      setMessages((p) => {
        const rest = p.filter((x) => x.id !== pending.id && x.id !== m.id);
        return [...rest, normalize(m)].sort((a, b) => (a.pending === b.pending ? a.id - b.id : a.pending ? 1 : -1));
      });
    } catch (e: any) {
      setMessages((p) => p.filter((x) => x.id !== pending.id));
      Alert.alert('Не отправлено', e.message || 'Проверьте соединение', onFail ? [{ text: 'Отмена', style: 'cancel' }, { text: 'Повторить', onPress: onFail }] : undefined);
    }
  };

  const sendText = (text: string) => {
    if (!target) return;
    socket.send({ type: 'typing', chat_id: chatId, typing: false });
    if (editing) {
      const m = editing;
      setEditing(null);
      api(`/messenger/api/message/${m.id}/edit/`, { json: { content: text } })
        .then((r) => upsert([r.message]))
        .catch((e) => Alert.alert('Не сохранено', e.message));
      return;
    }
    const reply = replyTo?.id;
    setReplyTo(null);
    const run = () => sendMessage(target, { content: text, replyTo: reply });
    deliver(makePending(text), run, () => sendText(text));
  };

  const sendFiles = async (files: PickedFile[], caption: string) => {
    if (!target) return;
    const reply = replyTo?.id;
    setReplyTo(null);
    // по одному: в мессенджере одно вложение на сообщение
    for (const [i, f] of files.entries()) {
      const content = i === 0 ? caption : '';
      await deliver(makePending(content, f), () => sendMessage(target, { content, file: f, replyTo: i === 0 ? reply : null }));
    }
  };

  const forwardTo = async (dest: (typeof chats)[number]) => {
    const m = forwardMsg!;
    setForwardMsg(null);
    try {
      await sendMessage(targetOfChat(dest, myId), { content: forwardText(m), forwardFrom: forwardsFile(m) ? m.id : null });
      if (dest.id !== chatId) router.replace({ pathname: '/chat/[id]', params: { id: String(dest.id) } });
    } catch (e: any) {
      Alert.alert('Не переслано', e.message);
    }
  };

  // ---------- действия над сообщением ----------
  const react = (m: Message, emoji: string) => {
    api(`/messenger/api/message/${m.id}/reaction/`, { json: { emoji } })
      .then((r) => setMessages((p) => p.map((x) => (x.id === m.id ? { ...x, reactions: r.reactions } : x))))
      .catch((e) => Alert.alert('Ошибка', e.message));
  };

  const msgActions = (m: Message): SheetAction[] => {
    if (m.is_revoked) return [{ label: 'Удалить у меня', icon: 'trash-outline', danger: true, onPress: () => deleteMsg(m, false) }];
    const recent = sentWithinHour(m);
    const a: SheetAction[] = [
      { label: 'Ответить', icon: 'arrow-undo-outline', onPress: () => (setEditing(null), setReplyTo(m)) },
    ];
    if (m.content) a.push({ label: 'Копировать текст', icon: 'copy-outline', onPress: () => Clipboard.setStringAsync(m.content) });
    a.push({ label: 'Переслать', icon: 'arrow-redo-outline', onPress: () => setForwardMsg(m) });
    if (m.attachment && m.attachment.type !== 'link' && m.attachment.type !== 'checklist' && m.attachment.url)
      a.push({ label: 'Сохранить / поделиться', icon: 'download-outline', onPress: () => openFile(m) });
    if (m.is_own && !m.has_attachment) a.push({ label: 'Изменить', icon: 'create-outline', onPress: () => (setReplyTo(null), setEditing(m)) });
    a.push({ label: 'Удалить у меня', icon: 'trash-outline', danger: true, onPress: () => deleteMsg(m, false) });
    if (m.is_own && recent) a.push({ label: 'Удалить у всех', icon: 'trash', danger: true, onPress: () => deleteMsg(m, true) });
    return a;
  };

  const deleteMsg = (m: Message, everyone: boolean) =>
    Alert.alert(everyone ? 'Удалить у всех?' : 'Удалить у меня?', everyone ? 'Сообщение исчезнет у всех участников.' : 'Сообщение останется у собеседника.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () =>
          api(`/messenger/api/message/${m.id}/${everyone ? 'delete-for-everyone' : 'delete-for-me'}/`, { method: 'POST' })
            .then(() =>
              setMessages((p) =>
                everyone
                  ? p.map((x) => (x.id === m.id ? { ...x, is_revoked: true, content: '', attachment: null, has_attachment: false, reactions: [] } : x))
                  : p.filter((x) => x.id !== m.id),
              ),
            )
            .catch((e) => Alert.alert('Не удалено', e.message)),
      },
    ]);

  const openFile = (m: Message) => shareAttachment(m.attachment!, m.id).catch((e) => Alert.alert('Не удалось открыть файл', e.message));

  // ---------- переход к сообщению (ответ, поиск) ----------
  const rows = useMemo(() => {
    const out: Row[] = [];
    messages.forEach((m, i) => {
      const prev = messages[i - 1];
      const newDay = !prev || !sameDay(prev.created_at, m.created_at);
      if (newDay) out.push({ kind: 'day', key: `d${m.created_at.slice(0, 10)}${m.id}`, label: dayLabel(m.created_at) });
      out.push({ kind: 'msg', m, showSender: !!chat?.is_group && (newDay || prev.sender_id !== m.sender_id) });
    });
    return out.reverse(); // список перевёрнут: свежее снизу
  }, [messages, chat?.is_group]);

  const jumpTo = async (id: number) => {
    setSearch(null);
    for (let i = 0; i < 15 && !msgsRef.current.some((m) => m.id === id); i++) {
      if (!(await loadOlder())) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    setTimeout(() => {
      const index = rows.length ? rowsRef.current.findIndex((r) => r.kind === 'msg' && r.m.id === id) : -1;
      if (index < 0) return Alert.alert('Сообщение не найдено', 'Возможно, оно удалено.');
      listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      setHighlight(id);
      setTimeout(() => setHighlight(null), 1600);
    }, 100);
  };
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    if (!search || search.q.trim().length < 2) return;
    const t = setTimeout(() => {
      setSearch((s) => s && { ...s, busy: true });
      api<{ messages: Message[] }>(`/messenger/api/chat-messages/${chatId}/search/`, { query: { q: search.q.trim() } })
        .then((r) => setSearch((s) => s && { ...s, results: r.messages, busy: false }))
        .catch(() => setSearch((s) => s && { ...s, busy: false }));
    }, 350);
    return () => clearTimeout(t);
  }, [search?.q, chatId]);

  // ---------- шапка ----------
  const u = chat?.other_user;
  const title = chat ? (chat.is_group ? chat.title : u?.name) : '';
  const subtitle = typing
    ? chat?.is_group
      ? `${typing} печатает…`
      : 'печатает…'
    : chat?.is_group
      ? `${chat.members_count ?? ''} участников`
      : u?.is_self
        ? 'заметки для себя'
        : presence(u);

  const openInfo = () => {
    if (!chat) return;
    if (chat.is_group) router.push({ pathname: '/group/[id]', params: { id: String(chat.id) } });
    else if (u && !u.is_self) openUser(u.id);
  };

  const headerActions: SheetAction[] = chat
    ? [
        { label: chat.is_group ? 'Информация о группе' : 'Открыть профиль', icon: 'person-outline', onPress: openInfo },
        { label: 'Найти в диалоге', icon: 'search-outline', onPress: () => setSearch({ q: '', results: [], busy: false }) },
        {
          label: muted ? 'Включить уведомления' : 'Отключить уведомления',
          icon: muted ? 'notifications-outline' : 'notifications-off-outline',
          onPress: () =>
            api(`/messenger/api/mute-chat/${chat.id}/`, { json: { mute: !muted } })
              .then((r) => {
                setChat((x) => x && { ...x, is_muted: r.is_muted });
                patchChat(chat.id, { is_muted: r.is_muted });
              })
              .catch((e) => Alert.alert('Ошибка', e.message)),
        },
        {
          label: 'Очистить историю',
          icon: 'brush-outline',
          danger: true,
          onPress: () =>
            Alert.alert('Очистить историю?', 'Сообщения удалятся только у вас.', [
              { text: 'Отмена', style: 'cancel' },
              {
                text: 'Очистить',
                style: 'destructive',
                onPress: () =>
                  api(`/messenger/api/delete-chat-history/${chat.id}/`, { method: 'POST' })
                    .then(() => setMessages([]))
                    .catch((e) => Alert.alert('Ошибка', e.message)),
              },
            ]),
        },
        {
          label: 'Удалить чат',
          icon: 'trash-outline',
          danger: true,
          onPress: () =>
            Alert.alert('Удалить чат?', 'Чат скроется у вас и вернётся с новым сообщением.', [
              { text: 'Отмена', style: 'cancel' },
              {
                text: 'Удалить',
                style: 'destructive',
                onPress: () =>
                  api(`/messenger/api/delete-chat/${chat.id}/`, { method: 'POST' })
                    .then(() => {
                      removeChat(chat.id);
                      router.back();
                    })
                    .catch((e) => Alert.alert('Ошибка', e.message)),
              },
            ]),
        },
      ]
    : [];

  if (error && !chat)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <Pressable onPress={() => router.back()} style={{ padding: 16 }} accessibilityLabel="Назад">
          <Ionicons name="chevron-back" size={26} color={c.text} />
        </Pressable>
        <Empty icon="cloud-offline-outline" title="Чат не открылся" text={error}>
          <Pressable onPress={load} style={{ marginTop: 16 }}>
            <Text style={{ color: c.accent, fontWeight: '700' }}>Повторить</Text>
          </Pressable>
        </Empty>
      </SafeAreaView>
    );
  if (!chat) return <Loading />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: c.border, backgroundColor: c.surface }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Назад">
          <Ionicons name="chevron-back" size={26} color={c.text} />
        </Pressable>
        {search ? (
          <TextInput
            autoFocus
            value={search.q}
            onChangeText={(q) => setSearch((s) => ({ q, results: q.trim().length < 2 ? [] : (s?.results ?? []), busy: false }))}
            placeholder="Поиск в диалоге"
            placeholderTextColor={c.textMuted}
            style={[styles.searchInput, { backgroundColor: c.surface2, color: c.text }]}
          />
        ) : (
          <Pressable onPress={openInfo} style={styles.headerInfo}>
            {u?.is_self ? (
              <Avatar icon="bookmark" size={40} />
            ) : (
              <Avatar size={40} url={u?.avatar_url} letter={chat.is_group ? chat.avatar_letter : u?.avatar_letter} online={u?.status === 'Online'} seed={chat.id} />
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={{ color: typing || u?.status === 'Online' ? c.accent : c.textMuted, fontSize: 12 }} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </Pressable>
        )}
        {search ? (
          <Pressable onPress={() => setSearch(null)} hitSlop={10}>
            <Text style={{ color: c.accent, fontWeight: '600' }}>Готово</Text>
          </Pressable>
        ) : (
          <>
            {!chat.is_group && !u?.is_self ? (
              <IconButton name="call-outline" label="Позвонить" onPress={() => Alert.alert('Звонки — скоро', 'Аудио- и видеозвонки появятся в следующих версиях.')} />
            ) : null}
            <IconButton name="ellipsis-horizontal" label="Действия" onPress={() => setHeaderMenu(true)} />
          </>
        )}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ flex: 1 }}>
          <FlatList
            ref={listRef}
            inverted
            data={rows}
            keyExtractor={(r) => (r.kind === 'day' ? r.key : String(r.m.id))}
            renderItem={({ item }) =>
              item.kind === 'day' ? (
                <DaySeparator label={item.label} />
              ) : (
                <MessageBubble
                  m={item.m}
                  showSender={item.showSender}
                  highlighted={highlight === item.m.id}
                  onLongPress={setMenuMsg}
                  onOpenImage={setImage}
                  onOpenVideo={(m) => setVideo(absUrl(m.attachment?.url))}
                  onOpenFile={openFile}
                  onReplyPress={jumpTo}
                  onReact={react}
                />
              )
            }
            onEndReached={() => loadOlder()}
            onEndReachedThreshold={0.6}
            ListFooterComponent={loadingOlder ? <ActivityIndicator color={c.accent} style={{ margin: 12 }} /> : null}
            ListEmptyComponent={
              <View style={{ transform: [{ scaleY: -1 }], paddingTop: 80 }}>
                <Empty icon="chatbubble-ellipses-outline" title="Сообщений пока нет" text="Напишите первым." />
              </View>
            }
            onScrollToIndexFailed={(info) => listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })}
            contentContainerStyle={{ paddingVertical: 8 }}
            keyboardShouldPersistTaps="handled"
          />

          {search && search.q.trim().length >= 2 ? (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
              {search.busy ? <ActivityIndicator color={c.accent} style={{ margin: 16 }} /> : null}
              <FlatList
                data={search.results}
                keyExtractor={(m) => String(m.id)}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={!search.busy ? <Empty icon="search" title="Ничего не найдено" /> : null}
                renderItem={({ item }) => (
                  <Pressable onPress={() => jumpTo(item.id)} style={[styles.result, { borderBottomColor: c.border }]}>
                    <Text style={{ color: c.accent, fontWeight: '600', fontSize: 13 }}>
                      {item.sender_name} · {dayLabel(item.created_at)}
                    </Text>
                    <Text style={{ color: c.text, marginTop: 2 }} numberOfLines={2}>
                      {item.content || item.attachment?.name || 'Вложение'}
                    </Text>
                  </Pressable>
                )}
              />
            </View>
          ) : null}
        </View>

        {!search ? (
          <Composer
            replyTo={replyTo}
            editing={editing}
            onCancelMode={() => (setReplyTo(null), setEditing(null))}
            onSendText={sendText}
            onSendFiles={sendFiles}
            onTyping={onTyping}
          />
        ) : null}
      </KeyboardAvoidingView>

      <Sheet visible={!!menuMsg} onClose={() => setMenuMsg(null)} actions={menuMsg ? msgActions(menuMsg) : []}>
        {menuMsg && !menuMsg.is_revoked ? (
          <View style={styles.quick}>
            {QUICK.map((e) => (
              <Pressable
                key={e}
                onPress={() => {
                  react(menuMsg, e);
                  setMenuMsg(null);
                }}
                style={[styles.quickBtn, { backgroundColor: menuMsg.reactions.some((r) => r.emoji === e && r.includes_me) ? c.accentFill : c.surface2 }]}
              >
                <Text style={{ fontSize: 22 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Sheet>
      <Sheet visible={headerMenu} onClose={() => setHeaderMenu(false)} title="Действия" actions={headerActions} />
      <ImageViewer uri={image ? absUrl(image.attachment?.url) : null} onClose={() => setImage(null)} onShare={image ? () => openFile(image) : undefined} />
      <VideoModal uri={video} onClose={() => setVideo(null)} />
      <ChatPicker visible={!!forwardMsg} title="Переслать в…" onPick={forwardTo} onClose={() => setForwardMsg(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, height: 40, borderRadius: 12, paddingHorizontal: 12, fontSize: 15 },
  result: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  quick: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, marginBottom: 8 },
  quickBtn: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
