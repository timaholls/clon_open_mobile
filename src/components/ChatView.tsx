import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect, useIsFocused, useNavigation } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { KeyboardController, KeyboardEvents, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeInDown, FadeInUp, FadeOutUp, useAnimatedStyle, useSharedValue, ZoomIn, ZoomOut } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Press, RowPress } from '@/components/Press';
import { ChatPicker } from '@/components/ChatPicker';
import { ChatWallpaper } from '@/components/ChatWallpaper';
import { Composer, type ComposerHandle, type PickedFile } from '@/components/Composer';
import { DaySeparator, LEAVE_MS, MessageBubble, loadImageRatios } from '@/components/MessageBubble';
import { OfflineBanner } from '@/components/OfflineBanner';
import { HeaderSkeleton, MessagesSkeleton } from '@/components/Skeleton';
import { Emoji, EmojiText } from '@/components/Emoji';
import { StickerPanel, panelHeight } from '@/components/StickerPanel';
import { Typing } from '@/components/TypingDots';
import { FocusMenu, MenuCard, MenuDivider, MenuItem, PopIn, type Anchor } from '@/components/FocusMenu';
import { DownloadIndicator, Gallery, VideoModal, shareAttachment, type GalleryAction, type GalleryItem } from '@/components/media';
import { Avatar, Empty, ErrorState, useReveal, type SheetAction } from '@/components/ui';
import { absUrl, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { startCall } from '@/lib/calls';
import { MSG_CACHE_LIMIT, getCached, persist, readCached, setCached, useCached } from '@/lib/cache';
import { onChatCommand } from '@/lib/chatCommands';
import { clearChatsViewing, getChatList, patchChat, setChatsViewing, useChatsSelector } from '@/lib/chats';
import { albumRun, newAlbumId, sendGif, sendSticker, type Gif, type Sticker } from '@/lib/compose';
import { dayLabel, membersLabel, presence, sameDay } from '@/lib/format';
import { forwardText, forwardsFile, sendMessage, targetOfChat, type Target } from '@/lib/messages';
import { fetchChecklist, type Checklist } from '@/lib/checklists';
import { useLowMotion } from '@/lib/motion';
import { markFreshReaction, withMyReaction } from '@/lib/reactions';
import { dropOutbox, enqueue, newNonce, outboxFor, subscribeOutbox } from '@/lib/outbox';
import { UploadCancelled, uploadMessage } from '@/lib/upload';
import { go, openUser } from '@/lib/nav';
import { clearViewingChat, setViewingChat } from '@/lib/push';
import { success, tap } from '@/lib/haptics';
import { useStableCallback } from '@/lib/hooks';
import { openOffice } from '@/lib/office';
import { useColors } from '@/lib/theme';
import type { Attachment, ChatInfo, ChatItem, Message } from '@/lib/types';
import { socket } from '@/lib/ws';

const PAGE = 40;
const QUICK = ['🤝', '🔥', '❤️', '👍', '👎', '🥰', '👏'];
const MORE_EMOJI = ['😂', '😮', '😢', '🙏', '👌', '🎉', '🤔', '😁', '💯', '✅', '❌', '👀', '🤯', '😡', '🥳', '🙈', '💪', '⚡', '🏆', '😎', '🤷', '🫡', '❗', '❓'];
const noop = () => {};
/** «4 прочитали» — с правильным окончанием */
const readersLabel = (n: number) => {
  const d = n % 10;
  const dd = n % 100;
  const w = d === 1 && dd !== 11 ? 'прочитал' : 'прочитали';
  return n ? `${n} ${w}` : 'Ещё не прочитали';
};

/** Временный id оптимистичного пузыря — отрицательный (с серверными не пересечётся) и строго растущий:
 *  заглушки альбома создаются в одну миллисекунду и должны встать в порядке выбора. */
let lastTemp = -Infinity;
const tempId = () => (lastTemp = Math.max(Date.now() - 1e13, lastTemp + 1));
/** «Удалить у всех» сервер разрешает только в течение часа. */
const sentWithinHour = (m: Message) => Date.now() - new Date(m.created_at).getTime() < 3600_000;

const byOrder = (a: Message, b: Message) => (a.pending === b.pending ? a.id - b.id : a.pending ? 1 : -1);

/** album — альбом (m — его первое сообщение) */
type Row = { kind: 'msg'; m: Message; showSender: boolean; head: boolean; tail: boolean; album?: Message[] } | { kind: 'day'; key: string; label: string };
const replyLabel = (m: Message) => m.content || (m.is_sticker ? 'Стикер' : 'Вложение');
/** Снимок чата в кэше (msg_<id>): шапка и последние подтверждённые сообщения — открытие без ожидания сети. */
type ChatCache = { chat: ChatInfo; messages: Message[]; hasMore: boolean };
const STALE_WAIT = 700;

/** search — открыть сразу с поиском по диалогу («поиск» в профиле, когда чата под ним нет). */
export type ChatParams = { id: string; user?: string; msg?: string; search?: string };

/**
 * Экран переписки. Отдельным экраном (маршрут chat/[id]) на телефоне и правой колонкой рядом
 * со списком на планшете — там onBack закрывает колонку, а не стек, а onOpenChat открывает другой
 * чат в той же колонке.
 */
export function ChatView({
  params,
  onBack = () => router.back(),
  embedded = false,
  onOpenChat,
}: {
  params: ChatParams;
  onBack?: () => void;
  embedded?: boolean;
  onOpenChat?: (p: { id: string; user?: string }) => void;
}) {
  const c = useColors();
  const { user: me } = useAuth();
  const myId = me!.id;
  const navigation = useNavigation();

  // ?user= — личный чат по собеседнику: id ищем в списке, чтобы шапка и кэш были сразу
  const uid = params.user ? Number(params.user) : 0;
  const dmId = useChatsSelector((s) =>
    uid ? s.chats.find((x) => !x.is_group && (x.other_user?.is_self ? uid === myId : x.other_user?.id === uid))?.id : undefined,
  );
  const seedId = uid ? dmId : Number(params.id);
  const [seed] = useState(() => (seedId ? getCached<ChatCache>(`msg_${seedId}`) : undefined));
  // Снимок отстал от списка чатов (новое пришло, пока приложение было свёрнуто или снимок с диска):
  // сначала коротко ждём сеть, чтобы не показать старое и тут же «догрузить» новое на глазах.
  const [stale] = useState(() => {
    const last = seed?.messages[seed.messages.length - 1];
    const at = getChatList().find((x) => x.id === seedId)?.last_message?.created_at;
    return !!last && !!at && Date.parse(at) > Date.parse(last.created_at) + 1000;
  });

  const [chat, setChat] = useState<ChatInfo | null>(seed?.chat ?? null);
  const [messages, setMessages] = useState<Message[]>(stale ? [] : (seed?.messages ?? []));
  const [hasMore, setHasMore] = useState(seed?.hasMore ?? false);
  /** переписка есть (с сервера или из кэша) — до этого вместо «Сообщений пока нет» скелетон */
  const [loaded, setLoaded] = useState(!!seed && !stale);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [menuMsg, setMenuMsg] = useState<Message | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<Anchor | null>(null);
  /** меню сообщения: действия / список прочитавших / все реакции */
  const [menuView, setMenuView] = useState<'actions' | 'readers'>('actions');
  const [moreEmoji, setMoreEmoji] = useState(false);
  // ряд реакций — по ширине экрана: на 360 и уже семь штук со стрелкой вылезали за край
  const { width: W } = useWindowDimensions();
  const quick = QUICK.slice(0, Math.max(4, Math.floor((W - 24 - 14 - 44) / 44)));
  const closeMenu = () => {
    setMenuMsg(null);
    setMenuView('actions');
    setMoreEmoji(false);
  };
  const onMsgLongPress = useStableCallback((m: Message, a?: Anchor) => {
    setMenuAnchor(a ?? null);
    setMenuMsg(m);
  });
  // действие из меню — после того как оно закрылось (iOS не покажет окно поверх закрывающегося)
  const fromMenu = (fn: () => void) => () => {
    closeMenu();
    setTimeout(fn, 250);
  };
  const [typing, setTyping] = useState('');
  const still = useLowMotion();
  const [image, setImage] = useState<Message | null>(null);
  /** миниатюра, по которой открыли фото, — из неё оно и вырастает */
  const [imageFrom, setImageFrom] = useState<Anchor | null>(null);
  /** удаляются: пузыри гаснут, строки уйдут следом */
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  const [video, setVideo] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  /** выделенные сообщения (режим выделения, пока не пусто) */
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const selecting = selected.size > 0;
  const [forwardMany, setForwardMany] = useState<Message[] | null>(null);
  /** очередь вернула отклонённый текст в черновик — поле ввода перечитывает его */
  const [draftRev, setDraftRev] = useState(0);

  const [highlight, setHighlight] = useState<number | null>(null);
  const [search, setSearch] = useState<{ q: string; results: Message[]; busy: boolean } | null>(null);

  const insets = useSafeAreaInsets();
  // keyboard-controller: высота клавиатуры кадр в кадр на UI-потоке (height отрицательная — это сдвиг вверх)
  const { height: kbHeight } = useReanimatedKeyboardAnimation();
  // Панель эмодзи/стикеров встаёт на место клавиатуры: отступ снизу — большее из клавиатуры и панели,
  // поэтому переключение между ними ничего не двигает. Отступ под «домашнюю» полоску панель делает сама.
  // Поиск GIF в панели открывает свою клавиатуру — тогда панель встаёт над ней (lift), иначе поле поиска под клавиатурой.
  const [panelH, setPanelH] = useState(0);
  const panelSV = useSharedValue(0);
  const lift = useSharedValue(0);
  const kbStyle = useAnimatedStyle(() => ({
    paddingBottom: lift.get() ? -kbHeight.get() + panelSV.get() : Math.max(-kbHeight.get(), panelSV.get(), insets.bottom - 8, 0),
  }));
  const panelStyle = useAnimatedStyle(() => ({ bottom: lift.get() ? -kbHeight.get() : 0 }));
  const composerRef = useRef<ComposerHandle>(null);
  const closePanel = useCallback(() => {
    panelSV.set(0);
    lift.set(0);
    setPanelH(0);
  }, [panelSV, lift]);
  const togglePanel = () => {
    if (panelH) {
      // клавиатура поднимется на место панели, а панель уберём, когда она встанет (keyboardDidShow);
      // в браузере событий клавиатуры нет — сразу
      if (Platform.OS === 'web') closePanel();
      composerRef.current?.focus();
      return;
    }
    const h = panelHeight();
    panelSV.set(h);
    setPanelH(h);
    KeyboardController.dismiss();
  };
  useEffect(() => {
    // клавиатура для поля ввода встала на место панели; для поиска GIF — панель остаётся
    const sub = KeyboardEvents.addListener('keyboardDidShow', () => composerRef.current?.isFocused() && closePanel());
    return () => sub.remove();
  }, [closePanel]);
  const listRef = useRef<FlatList<Row>>(null);
  /** анимация перехода в чат закончилась (колонкой на планшете перехода нет) */
  const [settled, setSettled] = useState(embedded);
  useEffect(() => {
    if (embedded) return;
    const done = () => setSettled(true);
    // событие нативного стека; таймер — если его не было (упрощённая графика, браузер)
    const off = navigation.addListener('transitionEnd' as never, done as never);
    const t = setTimeout(done, 600);
    return () => {
      off();
      clearTimeout(t);
    };
  }, [embedded, navigation]);
  // кнопка «вниз»: видна, когда отлистали историю; счётчик — сколько пришло, пока читали старое
  const [away, setAway] = useState(false);
  const awayRef = useRef(false);
  const [newCount, setNewCount] = useState(0);
  const onListScroll = useStableCallback((y: number) => {
    const a = y > 400;
    if (a === awayRef.current) return;
    awayRef.current = a;
    setAway(a);
    if (!a) setNewCount(0);
  });
  /**
   * На экране окно старой истории (jumpTo), не стыкующееся со свежими сообщениями: новые в него не
   * вставляем — между ними была бы дыра, которую ничто не заполнит. «Вниз» и отправка возвращают к свежим.
   */
  const [detached, setDetached] = useState(false);
  const detachedRef = useRef(false);
  const toBottom = () => {
    if (detachedRef.current) resync(true);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setNewCount(0);
  };
  const isFocused = useIsFocused();
  const focusedRef = useRef(isFocused);
  useEffect(() => {
    focusedRef.current = isFocused;
  }, [isFocused]);
  const msgsRef = useRef<Message[]>(messages);
  /** id сообщений, пришедших от других после открытия чата — только они появляются с анимацией */
  const liveIds = useRef(new Set<number>());
  useEffect(() => {
    msgsRef.current = messages;
  }, [messages]);
  /** первая загрузка с сервера прошла */
  const netDone = useRef(false);
  const firstLoad = useRef<Promise<void> | null>(null);
  /** на экране снимок из кэша — первая загрузка его заменяет, а не дополняет */
  const seeded = useRef(!!seed);
  /** отправлены или пришли сокетом в этом сеансе — замена снимка их не выбрасывает */
  const fresh = useRef(new Set<number>());
  const chatId = chat?.id ?? seedId ?? 0;
  // шапка — из строки списка, пока не ответил сервер; подписка на одно поле, а не на весь стор
  const listItem = useChatsSelector((s) => (chat ? undefined : s.chats.find((x) => x.id === chatId)));
  const listMuted = useChatsSelector((s) => s.chats.find((x) => x.id === chatId)?.is_muted);
  const head: ChatInfo | null = chat ?? listItem ?? null;
  const isGroup = !!head?.is_group;
  // участники группы — подсказки @упоминаний в поле ввода (себя не предлагаем)
  const membersQ = useCached(
    isGroup ? `members_${chatId}` : null,
    () =>
      api<{ members: { id: number; name: string; username: string; avatar_url?: string; avatar_thumb_url?: string }[] }>(
        `/messenger/api/group-members/${chatId}/`,
      ).then((r) => r.members),
    true,
  );
  const mentionMembers = useMemo(() => (membersQ.data ?? []).filter((u) => u.id !== myId && u.username), [membersQ.data, myId]);
  const muted = chat?.is_muted ?? listMuted ?? false;

  const normalize = useCallback(
    (m: Message): Message => {
      const own = m.sender_id === myId;
      // события сокета посчитаны для отправителя — у получателя is_own/is_read свои
      return own === m.is_own ? m : { ...m, is_own: own, is_read: own ? m.is_read : true };
    },
    [myId],
  );

  const upsert = useCallback(
    (incoming: Message[], replaceAll = false, echo = false) => {
      setMessages((prev) => {
        const known = new Map(prev.map((x) => [x.id, x]));
        // при замене оставляем заглушки и сообщения сеанса, но только новее страницы:
        // более старые оставили бы дыру, которую догрузка истории уже не заполнит
        const floor = incoming.length ? Math.min(...incoming.map((m) => m.id)) : 0;
        const map = replaceAll
          ? new Map(prev.filter((x) => x.pending || (fresh.current.has(x.id) && x.id > floor)).map((x) => [x.id, x]))
          : new Map(known);
        let changed = replaceAll;
        incoming.forEach((m) => {
          let n = normalize(m);
          const old = known.get(m.id);
          if (echo && !old && n.is_own) {
            // только для сокета: старое своё «ок» из страницы истории не должно занять место заглушки.
            // эхо своего сообщения из сокета приходит раньше ответа HTTP — занимает место заглушки с её ключом
            const p = [...map.values()].find(
              (x) => x.pending && x.content === n.content && !!x.attachment === !!n.attachment && (x.album_id ?? null) === (n.album_id ?? null),
            );
            if (p) {
              map.delete(p.id);
              // сообщение сохранено — очередь не должна слать повтор, даже если ответ HTTP потеряется
              dropOutbox(p.id);
              n = { ...n, key: p.key ?? String(p.id) };
            }
          }
          if (old?.key) n = { ...n, key: old.key };
          // неизменившееся — тот же объект: memo-пузыри не перерисовываются на каждом resync
          const same = old && JSON.stringify(old) === JSON.stringify(n) ? old : undefined;
          map.set(m.id, same ?? n);
          if (!same) changed = true;
        });
        return changed ? [...map.values()].sort(byOrder) : prev;
      });
    },
    [normalize],
  );

  // ---------- загрузка ----------
  const load = useCallback(async () => {
    setError('');
    const url = params.user ? `/messenger/api/chat-data/${params.user}/` : `/messenger/api/chat-data-by-id/${params.id}/`;
    // цепочкой, а не try/catch: условия внутри try React Compiler пока не компилирует
    await api(url, { query: { per_page: PAGE } })
      .then((r) => {
        const { messages: list, ...info } = r.chat;
        setChat(info);
        // снимок из кэша заменяем (удалённое с тех пор уйдёт); без него на экране только сообщения
        // этого сеанса — их сливаем, иначе отправленное до ответа пропало бы
        upsert(list, seeded.current && !netDone.current);
        setHasMore(r.pagination.has_more);
        netDone.current = true;
        setLoaded(true);
      })
      .catch((e: any) => setError(e.message || 'Не удалось открыть чат'));
  }, [params.id, params.user, upsert]);

  useEffect(() => {
    firstLoad.current = load();
  }, [load]);

  // отставший снимок — только если сеть не ответила за 0,7 с (медленная сеть, офлайн)
  useEffect(() => {
    if (!stale || !seed) return;
    const t = setTimeout(() => {
      if (netDone.current) return;
      upsert(seed.messages);
      setHasMore(seed.hasMore);
      setLoaded(true);
    }, STALE_WAIT);
    return () => clearTimeout(t);
  }, [stale, seed, upsert]);

  // Нет снимка в памяти — пробуем диск; скелетон появится, только если и там пусто (или чтение дольше 180 мс).
  useEffect(() => {
    if (seeded.current || !seedId) return;
    readCached<ChatCache>(`msg_${seedId}`).then((v) => {
      if (!v || netDone.current || seeded.current) return;
      seeded.current = true;
      setChat((x) => x ?? v.chat);
      upsert(v.messages);
      setHasMore(v.hasMore);
      setLoaded(true);
    });
  }, [seedId, upsert]);

  /** Догрузка свежей страницы (возврат в приложение, переподключение сокета); force — заменить ленту ею (выход из окна старой истории). */
  const resync = useCallback(
    async (force = false) => {
      if (!chatId) return;
      if (detachedRef.current && !force) return; // смотрят старую историю — свежее подтянется по «вниз»
      // сразу: пока идёт запрос, пришедшее сокетом встаёт в ленту и переживает замену (сообщения сеанса)
      const wasDetached = detachedRef.current;
      detachedRef.current = false;
      setDetached(false);
      // без try…finally: React Compiler такой try пока не компилирует
      await (async () => {
        const r = await api<{ messages: Message[]; has_more: boolean }>(`/messenger/api/chat-messages/${chatId}/`, { query: { per_page: PAGE } });
        const known = new Set(msgsRef.current.map((m) => m.id));
        // нет пересечения — пропущено больше страницы: дыру в истории не оставляем
        const gap = force || (msgsRef.current.some((m) => !m.pending) && !r.messages.some((m) => known.has(m.id)));
        upsert(r.messages, gap);
        if (gap) setHasMore(r.has_more);
      })().catch(() => {
        detachedRef.current = wasDetached;
        setDetached(wasDetached);
      });
    },
    [chatId, upsert],
  );

  // Через рефы, а не состояние: jumpTo зовёт это в цикле из одного и того же рендера,
  // и с замыканием каждый круг просил бы ту же страницу.
  const hasMoreRef = useRef(false);
  const olderBusy = useRef(false);
  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  const fetchOlder = async () => {
    if (olderBusy.current) return false;
    olderBusy.current = true;
    // без try…finally: React Compiler такой try пока не компилирует
    const ok = await fetchOlderPage().catch(() => false);
    olderBusy.current = false;
    setLoadingOlder(false);
    return ok;
  };
  const fetchOlderPage = async () => {
    // на экране может быть снимок из кэша, который первая загрузка заменит: ждём её, а не отвечаем
    // «больше нет» (jumpTo показал бы «сообщение удалено»); рефы обновляются после коммита
    if (!netDone.current) {
      await firstLoad.current;
      await new Promise((r) => setTimeout(r, 50));
    }
    const oldest = msgsRef.current.find((m) => !m.pending);
    if (!netDone.current || !hasMoreRef.current || !oldest) return false;
    setLoadingOlder(true);
    const r = await api(`/messenger/api/load-older-messages/${chatId}/`, { query: { before_message_id: oldest.id, per_page: PAGE } });
    // рефы — сразу, не дожидаясь рендера: следующий круг jumpTo пойдёт дальше
    const known = new Set(msgsRef.current.map((m) => m.id));
    msgsRef.current = [...r.messages.filter((m: Message) => !known.has(m.id)), ...msgsRef.current];
    hasMoreRef.current = r.has_more;
    upsert(r.messages);
    setHasMore(r.has_more);
    return r.messages.length > 0;
  };
  // Пока страница грузится, второй вызов ждёт её же, а не отвечает «больше нет» (jumpTo счёл бы, что сообщения нет).
  const olderP = useRef<Promise<boolean>>(Promise.resolve(false));
  const loadOlder = () => (olderBusy.current ? olderP.current : (olderP.current = fetchOlder()));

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
        clearChatsViewing(chatId);
        clearViewingChat(chatId);
      };
    }, [chatId]),
  );

  // ---------- команды с экранов профиля и группы (lib/chatCommands) ----------
  useEffect(
    () =>
      onChatCommand((cmd) => {
        if (cmd.chatId !== chatId) return;
        if (cmd.type === 'search') setSearch({ q: '', results: [], busy: false });
        else if (cmd.type === 'cleared') setMessages([]);
        else if (cmd.type === 'muted') setChat((x) => x && { ...x, is_muted: cmd.muted });
        else if (cmd.type === 'autoDelete') setChat((x) => x && { ...x, auto_delete_after: cmd.value });
      }),
    [chatId],
  );
  // открыли с ?search=1 — сразу поиск по диалогу
  const [searchOpened, setSearchOpened] = useState(false);
  if (params.search && !searchOpened) {
    setSearchOpened(true);
    setSearch({ q: '', results: [], busy: false });
  }

  const onChecklist = useStableCallback((messageId: number, checklist: Checklist) =>
    setMessages((p) => p.map((m) => (m.id === messageId ? { ...m, checklist } : m))),
  );
  const refreshChecklist = useStableCallback((messageId: number, id: number) => {
    fetchChecklist(id)
      .then((cl) => onChecklist(messageId, cl))
      .catch(() => {}); // обновится при следующем событии или открытии чата
  });

  // ---------- события сокета ----------
  useEffect(() => {
    if (!chatId) return;
    let typingTimer: ReturnType<typeof setTimeout>;
    let readStateTimer: ReturnType<typeof setTimeout>;
    const unsub = socket.subscribe((e) => {
      // первая загрузка не удалась (открыли без сети) — после переподключения повторяем её целиком
      if (e.type === 'resync') return void (netDone.current ? resync() : load());
      if (e.type === 'group_chat_destroyed' && e.chat_id === chatId) {
        // экран группы закроет себя сам; тут реагируем, только если чат сейчас на экране
        if (focusedRef.current) {
          Alert.alert('Группа удалена', 'Создатель удалил эту группу.');
          router.dismissTo('/');
        }
        return;
      }
      if (e.type === 'group_info_updated' && e.chat_id === chatId) {
        setChat((x) => x && { ...x, title: e.title, ...(e.avatar_url !== undefined ? { avatar_url: e.avatar_url, avatar_thumb_url: e.avatar_thumb_url } : {}) });
        return;
      }
      if (e.type === 'presence') {
        // «в сети» в шапке без перезагрузки (событие не привязано к чату — до фильтра по chat_id)
        setChat((x) =>
          x?.other_user && x.other_user.id === e.user_id
            ? { ...x, other_user: { ...x.other_user, status: e.online ? 'Online' : 'Offline', last_seen: e.online ? null : (e.last_seen ?? x.other_user.last_seen) } }
            : x,
        );
        return;
      }
      // чек-лист группы живёт и копией в личке с ChatCom — ищем по сообщению, а не по чату
      if (e.type === 'checklist_updated' || e.type === 'checklist_deleted') {
        const id = [e.group_message_id, e.dm_message_id].find((x) => msgsRef.current.some((m) => m.id === x));
        if (!id) return;
        if (e.type === 'checklist_deleted') setMessages((p) => p.filter((m) => m.id !== id));
        else refreshChecklist(id, e.checklist_id);
        return;
      }
      const eChat = e.chat_id ?? e.message?.chat_id;
      if (Number(eChat) !== chatId) return;
      switch (e.type) {
        case 'chat_joined':
          // пришедшее между загрузкой по HTTP и подключением сокета (холодный старт из push) — добираем
          firstLoad.current?.then(() => {
            if (netDone.current) resync();
          });
          break;
        case 'new_message':
        case 'message_notification': // то же сообщение личным каналом — доходит, даже если вход в комнату не прошёл
          // второе событие о том же сообщении (комната + личный канал) — уже учтено
          if (fresh.current.has(e.message.id)) break;
          if (detachedRef.current) {
            fresh.current.add(e.message.id);
            if (e.message.sender_id !== myId) setNewCount((n) => n + 1); // счётчик на кнопке «вниз»
            break;
          }
          if (e.message.sender_id !== myId && !msgsRef.current.some((m) => m.id === e.message.id)) liveIds.current.add(e.message.id);
          fresh.current.add(e.message.id);
          upsert([e.message], false, true);
          // права на отметки в событии посчитаны для отправителя — берём карточку для себя
          if (e.message.checklist) refreshChecklist(e.message.id, e.message.checklist.id);
          if (e.message.sender_id !== myId) {
            setTyping('');
            if (awayRef.current) setNewCount((n) => n + 1);
          }
          break;
        case 'message_edited':
          setMessages((p) => p.map((m) => (m.id === e.message_id ? { ...m, content: e.content, edited_at: e.edited_at } : m)));
          break;
        case 'message_pinned':
          setChat((x) => x && { ...x, pinned_message: e.pinned ?? null });
          break;
        case 'message_revoked':
          // удалённое у всех снимается с закрепа и на сервере
          setChat((x) => (x && x.pinned_message?.id === e.message_id ? { ...x, pinned_message: null } : x));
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
          // прочитал я сам (другое устройство) — галочки моих сообщений это не меняет
          if (e.user_id === myId) break;
          // уже прочитанные не трогаем: новый объект перерисовал бы пузырь
          if (e.message_id && !isGroup) setMessages((p) => p.map((m) => (m.id === e.message_id && !m.is_read ? { ...m, is_read: true } : m)));
          else {
            if (isGroup) {
              // в группе «прочитано» = прочитали все — точное состояние знает сервер. Спрашиваем,
              // только если есть свои непрочитанные («прочитано» не пропадает), и одним запросом
              // на пачку событий: открытие большой группы шлёт message_read от каждого читателя
              if (!msgsRef.current.some((m) => m.is_own && !m.is_read && !m.pending)) break;
              clearTimeout(readStateTimer);
              readStateTimer = setTimeout(() => {
                api(`/messenger/api/group-own-read-state/${chatId}/`)
                  .then((r) =>
                    setMessages((p) =>
                      p.map((m) => (m.is_own && m.id in r.statuses && m.is_read !== r.statuses[m.id] ? { ...m, is_read: r.statuses[m.id] } : m)),
                    ),
                  )
                  .catch(() => {});
              }, 1200);
            } else setMessages((p) => p.map((m) => (m.is_own && !m.is_read ? { ...m, is_read: true } : m)));
          }
          break;
      }
    });
    return () => {
      unsub();
      clearTimeout(typingTimer);
      clearTimeout(readStateTimer);
    };
  }, [chatId, isGroup, myId, upsert, resync, load, refreshChecklist]);

  // Очередь отправки: ждущие сети сообщения этого чата — на экран (с часиками), и их судьба отсюда.
  useEffect(() => {
    if (!chatId) return;
    const queued = outboxFor(chatId);
    if (queued.length)
      setMessages((p) => {
        const ids = new Set(p.map((x) => x.id));
        const add = queued.filter((q) => !ids.has(q.id));
        return add.length ? [...p, ...add].sort(byOrder) : p;
      });
    return subscribeOutbox((e) => {
      if (e.chatId !== chatId) return;
      if (e.type === 'sent') {
        fresh.current.add(e.message.id);
        setMessages((p) => {
          const pend = p.find((x) => x.id === e.tempId);
          const rest = p.filter((x) => x.id !== e.tempId && x.id !== e.message.id);
          // ключ заглушки остаётся у строки — ячейка не пересоздаётся. Но если его уже носит
          // другая строка (сервер без client_nonce сохранил повтор дублем) — свой ключ: одинаковые ломают список
          const key = pend?.key ?? String(e.tempId);
          return [...rest, { ...normalize(e.message), key: rest.some((x) => x.key === key) ? undefined : key }].sort(byOrder);
        });
      } else {
        // о сбое уже сказала очередь, текст она вернула в черновик — показываем его в поле
        setMessages((p) => p.filter((x) => x.id !== e.tempId));
        setDraftRev((n) => n + 1);
      }
    });
  }, [chatId, normalize]);

  // ---------- отправка ----------
  const target = head ? targetOfChat(head, myId) : null;

  const lastTypingSent = useRef(0);
  const onTyping = () => {
    if (!chatId || Date.now() - lastTypingSent.current < 3000) return;
    lastTypingSent.current = Date.now();
    socket.send({ type: 'typing', chat_id: chatId, typing: true });
  };

  const makePending = (content: string, file?: PickedFile, reply: Message | null = replyTo): Message => ({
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
      ? {
          url: file.uri,
          name: file.name,
          type: file.mimeType.startsWith('image/') ? 'image' : file.mimeType.startsWith('video/') ? 'video' : file.mimeType.startsWith('audio/') ? 'audio' : 'document',
          width: file.width,
          height: file.height,
        }
      : null,
    reply_to: reply ? { id: reply.id, sender_name: reply.sender_name, content: replyLabel(reply) } : null,
    is_revoked: false,
    reactions: [],
    pending: true,
  });

  /** Заглушки — в ленту и к низу. */
  const showPending = (...list: Message[]) => {
    setMessages((p) => [...p, ...list]);
    // после того как строка встанет: иначе подстройка позиции (maintainVisibleContentPosition) гасит анимацию прокрутки
    requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
  };
  /** Ответ сервера — на место заглушки; её ключ остаётся у строки: ячейка не пересоздаётся, фото не мигает. */
  const replacePending = (pending: Message, m: Message) => {
    fresh.current.add(m.id);
    setMessages((p) => {
      const rest = p.filter((x) => x.id !== pending.id && x.id !== m.id);
      return [...rest, { ...normalize(m), key: pending.key ?? String(pending.id) }].sort(byOrder);
    });
  };
  const dropPending = (ids: number[]) => setMessages((p) => p.filter((x) => !ids.includes(x.id)));

  /** Отправка с оптимистичным пузырём; при ошибке — пузырь убираем и честно говорим. */
  const deliver = async (pending: Message, run: () => Promise<Message>, onFail?: () => void) => {
    showPending(pending);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      replacePending(pending, await run());
    })().catch((e: any) => {
      dropPending([pending.id]);
      if (e instanceof UploadCancelled) return; // отменили сами — не ошибка
      Alert.alert('Не отправлено', e.message || 'Проверьте соединение', onFail ? [{ text: 'Отмена', style: 'cancel' }, { text: 'Повторить', onPress: onFail }] : undefined);
    });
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
    tap();
    if (detachedRef.current) resync(true); // своё сообщение — к свежим, а не после окна старой истории
    const reply = replyTo?.id ?? null;
    setReplyTo(null);
    // через очередь: без сети сообщение ждёт (часики) и уходит само, а не пропадает с ошибкой
    const pending = makePending(text);
    showPending(pending);
    enqueue({ chatId, target, content: text, replyTo: reply, pending });
  };

  /**
   * Файлы — по одному сообщению на файл (одно вложение на сообщение), строго по очереди: порядок
   * в ленте — по id. Альбом — у всех общий album_id, подпись и ответ — у первого. Заглушки встают
   * все сразу — сетка альбома появляется целиком, у каждой плитки свои проценты и крестик.
   */
  const sendFiles = async (files: PickedFile[], caption: string, asAlbum = false) => {
    if (!target) return;
    if (detachedRef.current) resync(true);
    const reply = replyTo;
    setReplyTo(null);
    const albumId = asAlbum && files.length > 1 ? newAlbumId() : null;
    const pendings = files.map((f, i) => ({ ...makePending(i ? '' : caption, f, i ? null : reply), album_id: albumId, progress: 0 }));
    showPending(...pendings);
    let first = true; // подпись — первому, который реально ушёл (первый могли отменить)
    for (const [i, f] of files.entries()) {
      const pending = pendings[i];
      if (skipped.current.delete(pending.id)) continue; // отменили, не дождавшись очереди
      const up = uploadMessage(target, { content: first ? caption : '', file: f, replyTo: first ? (reply?.id ?? null) : null, albumId: albumId ?? undefined }, (progress) =>
        setMessages((p) => p.map((x) => (x.id === pending.id ? { ...x, progress } : x))),
      );
      uploads.current.set(pending.id, up.abort);
      // без try…finally: React Compiler такой try пока не компилирует
      const err: any = await up.promise.then(
        (msg) => void replacePending(pending, msg),
        (e) => e ?? new Error(),
      );
      uploads.current.delete(pending.id);
      if (!err) {
        first = false;
        continue;
      }
      dropPending([pending.id]);
      if (err instanceof UploadCancelled) continue; // отменили этот — остальные идут дальше
      // остальные не шлём: альбом пришёл бы с дырой
      dropPending(pendings.slice(i + 1).map((x) => x.id));
      Alert.alert('Не отправлено', err.message || 'Проверьте соединение');
      return;
    }
  };
  const uploads = useRef(new Map<number, () => void>());
  const skipped = useRef(new Set<number>());
  const onCancelUpload = useStableCallback((m: Message) => {
    const abort = uploads.current.get(m.id);
    if (abort) return abort();
    // ещё ждёт своей очереди — просто не отправлять
    skipped.current.add(m.id);
    dropPending([m.id]);
  });

  /** Стикер и GIF: файл берёт сервер, поэтому обычный JSON; nonce — повтор после потерянного ответа не задвоит. */
  const sendServerFile = (attachment: Attachment, isSticker: boolean, run: (t: Target, o: { replyTo: number | null; nonce: string }) => Promise<Message>) => {
    if (!target) return;
    tap();
    if (detachedRef.current) resync(true);
    const o = { replyTo: replyTo?.id ?? null, nonce: newNonce() };
    const pending: Message = { ...makePending(''), has_attachment: true, attachment, is_sticker: isSticker };
    setReplyTo(null);
    const t = target;
    const go = () => void deliver(pending, () => run(t, o), go);
    go();
  };
  const onSticker = (s: Sticker) =>
    sendServerFile({ url: absUrl(s.url), name: 'sticker', type: 'image', width: s.width, height: s.height }, true, (t, o) => sendSticker(t, s.id, o));
  const onGif = (g: Gif) =>
    sendServerFile({ url: g.preview_url, name: 'GIF.gif', type: 'image', width: g.width, height: g.height }, false, (t, o) => sendGif(t, g.id, o));

  const forwardTo = async (dest: ChatItem) => {
    // одно сообщение из меню или пачка выделенных — по порядку ленты
    const list = forwardMsg ? [forwardMsg] : forwardMany ?? [];
    setForwardMsg(null);
    setForwardMany(null);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      const t = targetOfChat(dest, myId);
      // альбом уходит альбомом: у пересланных свой общий album_id (исходный сервер не переносит)
      const albums = new Map<string, string>();
      const albumFor = (id: string) => albums.get(id) ?? albums.set(id, newAlbumId()).get(id)!;
      for (const m of list) {
        const file = forwardsFile(m);
        await sendMessage(t, { content: forwardText(m), forwardFrom: file ? m.id : null, albumId: file && m.album_id ? albumFor(m.album_id) : undefined });
      }
      // пока ждали ответа, экран могли закрыть — replace тогда заменил бы список чатов
      if (dest.id !== chatId && navigation.isFocused()) {
        // колонкой на планшете — меняем колонку: replace заменил бы весь экран со списком
        if (onOpenChat) onOpenChat({ id: String(dest.id) });
        else router.replace({ pathname: '/chat/[id]', params: { id: String(dest.id) } });
      }
    })().catch((e: any) => {
      Alert.alert('Не переслано', e.message);
    });
  };

  /** Трубка в карточке звонка — тот же звонок, что из шапки: собеседнику или в группу. */
  const onCallBack = useStableCallback((video: boolean) => {
    const name = head?.title || head?.other_user?.name || '';
    if (isGroup) startCall({ chat_id: chatId }, video, { name });
    else if (head?.other_user) startCall({ user_id: head.other_user.id }, video, { name: head.other_user.name, avatar: head.other_user.avatar_thumb_url || head.other_user.avatar_url });
  });

  // ---------- строки ленты ----------
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      const prev = messages[i - 1];
      const newDay = !prev || !sameDay(prev.created_at, m.created_at);
      if (newDay) out.push({ kind: 'day', key: `d${m.created_at.slice(0, 10)}${m.key ?? m.id}`, label: dayLabel(m.created_at) });
      // альбом — одной строкой: ключ, день и подпись автора — по первому сообщению
      const n = albumRun(messages, i);
      // после серой плашки «… добавил(а) …» автор снова подписан — серия прервалась
      const head = newDay || prev.sender_id !== m.sender_id || !!prev.service;
      // серия одного автора: пузыри склеены (внутренние углы скруглены меньше), как в Telegram
      const next = messages[i + n];
      const tail = !next || !sameDay(m.created_at, next.created_at) || next.sender_id !== m.sender_id || !!next.service;
      out.push({ kind: 'msg', m, showSender: isGroup && head, head, tail, ...(n > 1 ? { album: messages.slice(i, i + n) } : {}) });
      i += n - 1;
    }
    return out.reverse(); // список перевёрнут: свежее снизу
  }, [messages, isGroup]);
  /** Альбом по id его первого сообщения — меню и выделение действуют на весь альбом. */
  const albumOf = (m: Message) => {
    const r = rows.find((x) => x.kind === 'msg' && x.m.id === m.id);
    return (r?.kind === 'msg' && r.album) || null;
  };
  const rowHas = (r: Row, id: number) => r.kind === 'msg' && (r.m.id === id || !!r.album?.some((x) => x.id === id));

  // ---------- действия над сообщением ----------
  const react = (m: Message, emoji: string) => {
    const put = (reactions: Message['reactions']) => setMessages((p) => p.map((x) => (x.id === m.id ? { ...x, reactions } : x)));
    markFreshReaction(m.id, emoji);
    put(withMyReaction(m.reactions, emoji)); // сразу, сервер догонит; отказал — вернуть как было
    api(`/messenger/api/message/${m.id}/reaction/`, { json: { emoji } })
      .then((r) => put(r.reactions))
      .catch((e) => {
        put(m.reactions);
        Alert.alert('Не отправлено', e.message);
      });
  };

  // у альбома (m — первое сообщение): ответ — на первое, пересылка и удаление — всех, текст — подпись
  const msgActions = (m: Message): SheetAction[] => {
    if (m.is_revoked) return [{ label: 'Удалить у меня', icon: 'trash-outline', danger: true, onPress: () => deleteMsg([m], false) }];
    const album = albumOf(m);
    const all = album ?? [m];
    const text = album ? (album.find((x) => x.content)?.content ?? '') : m.content;
    const recent = all.every(sentWithinHour);
    const a: SheetAction[] = [
      { label: 'Ответить', icon: 'arrow-undo-outline', onPress: () => (setEditing(null), setReplyTo(m)) },
    ];
    if (text) a.push({ label: album ? 'Копировать подпись' : 'Копировать текст', icon: 'copy-outline', onPress: () => Clipboard.setStringAsync(text).then(success) });
    a.push({ label: 'Переслать', icon: 'arrow-redo-outline', onPress: () => (album ? setForwardMany(album) : setForwardMsg(m)) });
    if (!album && m.attachment && m.attachment.type !== 'link' && m.attachment.type !== 'checklist' && m.attachment.url)
      a.push({ label: 'Сохранить / поделиться', icon: 'download-outline', onPress: () => openFile(m) });
    if (m.is_own && !m.has_attachment && !m.service) a.push({ label: 'Изменить', icon: 'create-outline', onPress: () => (setReplyTo(null), setEditing(m)) });
    const pinnedId = chat?.pinned_message?.id;
    a.push({ label: pinnedId === m.id ? 'Открепить' : 'Закрепить', icon: 'pin-outline', onPress: () => pinMessage(pinnedId === m.id ? null : m) });

    a.push({ label: 'Удалить у меня', icon: 'trash-outline', danger: true, onPress: () => deleteMsg(all, false) });
    if (m.is_own && recent) a.push({ label: 'Удалить у всех', icon: 'trash', danger: true, onPress: () => deleteMsg(all, true) });
    return a;
  };

  // закреп одного сообщения на чат — общий для всех участников (как на сайте)
  const pinMessage = (m: Message | null) =>
    api(`/messenger/api/chat/${chatId}/pin-message/`, { json: { message_id: m?.id ?? null } })
      .then((r) => setChat((x) => x && { ...x, pinned_message: r.pinned ?? null }))
      .catch((e) => Alert.alert('Ошибка', e.message));

  // ---------- выделение нескольких ----------
  const selectedMsgs = () => messages.filter((m) => selected.has(m.id)); // по порядку в ленте
  const onToggleSelect = useStableCallback((m: Message) => {
    const ids = (albumOf(m) ?? [m]).map((x) => x.id); // альбом — целиком
    setSelected((s) => {
      const n = new Set(s);
      const on = !n.has(m.id);
      ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
      return n;
    });
  });
  const copySelected = () => {
    const text = selectedMsgs()
      .map((m) => (isGroup ? `${m.sender_name}: ` : '') + (m.content || (m.attachment ? `[${m.attachment.name || 'вложение'}]` : '')))
      .join('\n');
    Clipboard.setStringAsync(text).then(success);
    setSelected(new Set());
  };
  /** Пузыри гаснут, строки уходят из ленты следом. */
  const fadeOut = (ids: Set<number>) => {
    setLeaving(ids);
    setTimeout(() => {
      setMessages((p) => p.filter((x) => !ids.has(x.id)));
      setLeaving(new Set());
    }, LEAVE_MS);
  };
  /** Удалить пачку (выделенные, альбом): по запросу на сообщение; что не вышло — честно сказать. */
  const removeMsgs = (list: Message[], everyone: boolean) =>
    Promise.allSettled(list.map((m) => api(`/messenger/api/message/${m.id}/${everyone ? 'delete-for-everyone' : 'delete-for-me'}/`, { method: 'POST' }))).then((res) => {
      const ok = new Set(list.filter((_, i) => res[i].status === 'fulfilled').map((m) => m.id));
      if (everyone)
        setMessages((p) => p.map((x) => (ok.has(x.id) ? { ...x, is_revoked: true, content: '', attachment: null, has_attachment: false, reply_to: null, reactions: [] } : x)));
      else fadeOut(ok);
      if (ok.size < list.length) {
        const err = res.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason;
        Alert.alert('Не удалено', list.length > 1 ? `Не удалось удалить: ${list.length - ok.size}` : err?.message);
      }
    });

  const deleteSelected = () => {
    const list = selectedMsgs();
    const canEveryone = list.every((m) => m.is_own && sentWithinHour(m) && !m.is_revoked);
    const run = (everyone: boolean) => {
      setSelected(new Set());
      removeMsgs(list, everyone);
    };
    Alert.alert(`Удалить ${list.length}?`, undefined, [
      { text: 'Отмена', style: 'cancel' },
      ...(canEveryone ? [{ text: 'Удалить у всех', style: 'destructive' as const, onPress: () => run(true) }] : []),
      { text: 'Удалить у меня', style: 'destructive', onPress: () => run(false) },
    ]);
  };

  const deleteMsg = (list: Message[], everyone: boolean) =>
    Alert.alert(everyone ? 'Удалить у всех?' : 'Удалить у меня?', everyone ? 'Сообщение исчезнет у всех участников.' : 'Сообщение останется у собеседника.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: () => removeMsgs(list, everyone) },
    ]);

  const openFile = (m: Message) => shareAttachment(m.attachment!, m.id).catch((e) => Alert.alert('Не удалось открыть файл', e.message));

  // ---------- переход к сообщению (ответ, поиск) ----------
  const extraData = useMemo(() => [highlight, selected, leaving], [highlight, selected, leaving]);
  // пропорции старых фото без размеров — с диска, чтобы пузыри сразу встали нужной формы
  useEffect(loadImageRatios, []);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
    // ячейки новых сообщений уже созданы с анимацией; ячейка, пересозданная прокруткой, проявляться заново не должна
    liveIds.current.clear();
  }, [rows]);

  const jumpRetry = useRef(0);
  const jumpTo = async (id: number) => {
    setSearch(null);
    jumpRetry.current = 0;
    // рядом — догружаем историю подряд, лента остаётся цельной
    for (let i = 0; i < 3 && !msgsRef.current.some((m) => m.id === id); i++) {
      if (!(await loadOlder())) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!msgsRef.current.some((m) => m.id === id) && netDone.current) {
      // далеко (поиск ищет по всей истории): не листаем сотни страниц, а берём окно, которое
      // кончается на нём, и показываем его вместо ленты — со свежими оно не стыкуется
      // цепочкой, а не try/catch: условия внутри try React Compiler пока не компилирует
      const failed = await api<{ messages: Message[]; has_more: boolean }>(`/messenger/api/load-older-messages/${chatId}/`, {
        query: { before_message_id: id + 1, per_page: PAGE },
      }).then(
        (r) => {
          if (!r.messages.some((m) => m.id === id)) return false;
          detachedRef.current = true;
          setDetached(true);
          hasMoreRef.current = r.has_more;
          setHasMore(r.has_more);
          setMessages((p) => [...r.messages.map(normalize), ...p.filter((x) => x.pending)].sort(byOrder));
          return false;
        },
        (e: any) => (Alert.alert('Не удалось открыть сообщение', e.message), true),
      );
      if (failed) return;
    }
    setTimeout(() => {
      const index = rows.length ? rowsRef.current.findIndex((r) => rowHas(r, id)) : -1;
      if (index < 0) return Alert.alert('Сообщение не найдено', 'Возможно, оно удалено.');
      listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      setHighlight(id);
      setTimeout(() => setHighlight(null), 1600);
    }, 100);
  };

  // открыли из поиска по всем чатам — после загрузки прыгаем к найденному сообщению (один раз)
  const jumpedTo = useRef<string | null>(null);
  const jumpLater = useEffectEvent((id: number) => setTimeout(() => jumpTo(id), 300));
  useEffect(() => {
    if (!params.msg || !loaded || jumpedTo.current === params.msg) return;
    jumpedTo.current = params.msg;
    jumpLater(Number(params.msg));
  }, [params.msg, loaded]);
  // Постоянные ссылки для memo-пузырей: иначе каждое «печатает…» перерисовывало всю ленту.
  const onOpenImage = useStableCallback((m: Message, from?: Anchor) => {
    setImageFrom(from ?? null);
    setImage(m);
  });
  const onOpenVideo = useStableCallback((m: Message) => setVideo(absUrl(m.attachment?.url)));
  // Word и Excel — в просмотре, остальное — в приложении телефона
  const onOpenFile = useStableCallback((m: Message) => openOffice(m.attachment!, m.id) || openFile(m));
  const onJump = useStableCallback(jumpTo);
  const onReact = useStableCallback(react);
  const onSwipeReply = useStableCallback((m: Message) => {
    tap();
    setEditing(null);
    setReplyTo(m);
  });

  // Галерея: все загруженные фото чата по порядку — листать влево-вправо от открытого.
  const galleryItems = useMemo<GalleryItem[]>(
    () =>
      messages
        .filter((m) => !m.pending && !m.is_revoked && !m.is_sticker && m.attachment?.type === 'image' && m.attachment.url)
        .map((m) => ({ id: m.id, uri: absUrl(m.attachment!.url), thumb: absUrl(m.attachment!.thumb_url) || null })),
    [messages],
  );
  const galleryIndex = image ? Math.max(0, galleryItems.findIndex((g) => g.id === image.id)) : null;
  const msgById = (id: number) => msgsRef.current.find((m) => m.id === id);
  // закрыть галерею и уже потом открыть другое окно: iOS не показывает окно поверх затухающего
  const afterClose = (fn: () => void) => {
    setImage(null);
    setTimeout(fn, 400);
  };
  const galleryActions: GalleryAction[] = [
    { label: 'Перейти к сообщению', icon: 'chatbubble-outline', onPress: (g) => afterClose(() => onJump(g.id)) },
    { label: 'Сохранить или поделиться', icon: 'share-outline', onPress: (g) => { const m = msgById(g.id); if (m) openFile(m); } },
    { label: 'Переслать', icon: 'arrow-redo-outline', onPress: (g) => { const m = msgById(g.id); if (m) afterClose(() => setForwardMsg(m)); } },
    { label: 'Ответить', icon: 'arrow-undo-outline', onPress: (g) => { const m = msgById(g.id); if (m) afterClose(() => (setEditing(null), setReplyTo(m))); } },
  ];

  useEffect(() => {
    if (!search || search.q.trim().length < 2) return;
    let live = true; // ответ на прежний запрос не должен затереть результаты текущего
    const t = setTimeout(() => {
      setSearch((s) => s && { ...s, busy: true });
      api<{ messages: Message[] }>(`/messenger/api/chat-messages/${chatId}/search/`, { query: { q: search.q.trim() } })
        .then((r) => {
          if (live) setSearch((s) => s && { ...s, results: r.messages, busy: false });
        })
        .catch(() => {
          if (live) setSearch((s) => s && { ...s, busy: false });
        });
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [search?.q, chatId]);

  // Android «назад» в поиске закрывает поиск, при выделении — снимает выделение, а не закрывает чат.
  // useFocusEffect — чтобы не перехватывать «назад» у экранов поверх.
  // и закрывает панель эмодзи/стикеров
  const searching = !!search;
  const panelOpen = !!panelH;
  useFocusEffect(
    useCallback(() => {
      if (!searching && !selecting && !panelOpen) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (selecting) setSelected(new Set());
        else if (searching) setSearch(null);
        else closePanel();
        return true;
      });
      return () => sub.remove();
    }, [searching, selecting, panelOpen, closePanel]),
  );

  // Шапка и последние 300 подтверждённых сообщений — в кэш (офлайн-чтение; заглушки с локальными файлами не пишем).
  useEffect(() => {
    // окно старой истории — не «последние сообщения»: в кэш не пишем, иначе им открывался бы чат
    if (!chat || !loaded || detached) return;
    const saved = messages.filter((m) => !m.pending);
    // на диск — после ухода из чата (persist ниже) или при сворачивании: не посреди прокрутки
    setCached(`msg_${chat.id}`, { chat, messages: saved.slice(-MSG_CACHE_LIMIT), hasMore: hasMore || saved.length > MSG_CACHE_LIMIT } satisfies ChatCache, 'deferred');
  }, [chat, messages, hasMore, loaded, detached]);
  const cachedChatId = chat?.id;
  useEffect(() => {
    if (cachedChatId) return () => persist(`msg_${cachedChatId}`);
  }, [cachedChatId]);

  // ---------- шапка ----------
  const u = head?.other_user;
  const title = head ? (head.is_group ? head.title : u?.name) : '';
  const subtitle = head?.is_group
      ? head.members_count != null
        ? membersLabel(head.members_count)
        : ''
      : u?.is_self
        ? 'заметки для себя'
        : presence(u);

  const openInfo = () => {
    if (!head) return;
    if (head.is_group) go({ pathname: '/group/[id]', params: { id: String(head.id) } });
    // «Избранное»: профиля нет, но вложения есть — тот же экран, в режиме «Избранного»
    else if (u) openUser(u.is_self ? myId : u.id);
  };

  // «⋮» в шапке: поиск по диалогу и профиль — меню у кнопки
  const moreRef = useRef<View>(null);
  const [moreAnchor, setMoreAnchor] = useState<Anchor | null>(null);
  const openMore = () => moreRef.current?.measureInWindow((x, y, width, height) => setMoreAnchor({ x, y, width, height }));
  const fromMore = (fn: () => void) => () => {
    setMoreAnchor(null);
    setTimeout(fn, 200);
  };
  // непрочитанные в остальных чатах — на кнопке «назад», как в Telegram
  const reveal = useReveal(loaded);
  const unreadElsewhere = useChatsSelector((st) => st.chats.reduce((n, x) => (x.id === chatId || x.is_muted ? n : n + (x.unread_count || 0)), 0));

  if (error && !head)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <Press onPress={() => onBack()} style={{ padding: 16 }} accessibilityLabel="Назад">
          <Ionicons name="chevron-back" size={26} color={c.text} />
        </Press>
        <Empty icon="cloud-offline-outline" title="Чат не открылся" text={error}>
          <Press onPress={load} style={{ marginTop: 16 }}>
            <Text style={{ color: c.accent, fontWeight: '700' }}>Повторить</Text>
          </Press>
        </Empty>
      </SafeAreaView>
    );

  // шапка и плашки (закреп, выделение) — сплошные полосы над лентой: под ними ничего не просвечивает
  const pinned = chat?.pinned_message;
  const bars = selecting ? (
        <Animated.View key="select" entering={FadeInUp.duration(180)} style={[styles.selectBar, { borderBottomColor: c.border, backgroundColor: c.surface }]}>
          <Press onPress={() => setSelected(new Set())} hitSlop={10} accessibilityLabel="Отменить выделение">
            <Ionicons name="close" size={24} color={c.text} />
          </Press>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '700', flex: 1 }}>Выбрано: {selected.size}</Text>
        </Animated.View>
      ) : pinned ? (
        // закреплённое сообщение: тап — к нему, крестик — открепить
        <Animated.View key="pin" entering={FadeInUp.duration(180)} exiting={FadeOutUp.duration(130)}>
        <Press scaleTo={0.985} onPress={() => onJump(pinned.id)} style={[styles.pinBar, { borderBottomColor: c.border, backgroundColor: c.surface }]}>
          <View style={[styles.pinLine, { backgroundColor: c.accent }]} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.accent, fontSize: 13, fontWeight: '700' }}>Закреплённое сообщение</Text>
            <EmojiText style={{ color: c.text, fontSize: 14 }} numberOfLines={1} text={(pinned.text || 'Вложение').slice(0, 120)} />
          </View>
          <Press onPress={() => pinMessage(null)} hitSlop={10} accessibilityLabel="Открепить">
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Press>
        </Press>
        </Animated.View>
      ) : null;
  const canCall = !!head && !u?.is_self && (isGroup || !!head.other_user);
  // шапка — сплошная полоса, как в Telegram/WhatsApp: назад, аватар, имя, звонок, видео, «⋮»
  const topBar = (
    <View style={[styles.header2, { borderBottomColor: c.border, backgroundColor: c.bg }]}>
      <Press
        onPress={() => onBack()}
        hitSlop={8}
        accessibilityLabel={embedded ? 'Закрыть чат' : unreadElsewhere ? `Назад, непрочитанных ${unreadElsewhere}` : 'Назад'}
        style={styles.backBtn}
      >
        <Ionicons name={embedded ? 'close' : 'arrow-back'} size={24} color={c.text} />
        {!embedded && unreadElsewhere ? (
          <View style={[styles.backBadge, { backgroundColor: c.accentFill }]}>
            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{unreadElsewhere > 999 ? '999+' : unreadElsewhere}</Text>
          </View>
        ) : null}
      </Press>
      {!head ? (
        <View style={{ flex: 1 }}>
          <HeaderSkeleton />
        </View>
      ) : (
        <Press
          scaleTo={0.97}
          onPress={openInfo}
          accessibilityLabel={head.is_group ? 'Информация о группе' : 'Профиль'}
          style={styles.titleBox}
        >
          {u?.is_self ? (
            <Avatar icon="bookmark" size={40} />
          ) : (
            <Avatar size={40} url={head.is_group ? head.avatar_url : u?.avatar_url} thumb={head.is_group ? head.avatar_thumb_url : u?.avatar_thumb_url} letter={head.is_group ? head.avatar_letter : u?.avatar_letter} seed={head.id} />
          )}
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                {title}
              </Text>
              {muted ? <Ionicons name="volume-mute" size={14} color={c.textMuted} /> : null}
            </View>
            {typing ? (
              <View style={{ flexDirection: 'row' }}>
                <Typing who={isGroup ? typing : undefined} color={c.accent} />
              </View>
            ) : subtitle ? (
              <Animated.Text key={subtitle} entering={FadeIn.duration(180)} style={{ color: c.textMuted, fontSize: 13 }} numberOfLines={1}>
                {subtitle}
              </Animated.Text>
            ) : null}
          </View>
        </Press>
      )}
      {canCall ? (
        <>
          <Press onPress={() => onCallBack(false)} hitSlop={6} accessibilityLabel="Аудиозвонок" style={styles.headBtn}>
            <Ionicons name="call-outline" size={22} color={c.text} />
          </Press>
          <Press onPress={() => onCallBack(true)} hitSlop={6} accessibilityLabel="Видеозвонок" style={styles.headBtn}>
            <Ionicons name="videocam-outline" size={24} color={c.text} />
          </Press>
        </>
      ) : null}
      {head ? (
        <Press ref={moreRef} onPress={openMore} hitSlop={6} accessibilityLabel="Ещё" style={styles.headBtn}>
          <Ionicons name="ellipsis-vertical" size={22} color={c.text} />
        </Press>
      ) : null}
    </View>
  );

  return (
    // колонкой на планшете верхний отступ уже дал экран списка
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={embedded ? [] : ['top']}>
      {search ? (
        <>
        <View style={[styles.header, { borderBottomColor: c.border, backgroundColor: c.surface }]}>
            <Press onPress={() => onBack()} hitSlop={10} accessibilityLabel={embedded ? 'Закрыть чат' : 'Назад'}>
              <Ionicons name={embedded ? 'close' : 'chevron-back'} size={26} color={c.text} />
            </Press>
            <TextInput
              autoFocus
              value={search.q}
              onChangeText={(q) => setSearch((s) => ({ q, results: q.trim().length < 2 ? [] : (s?.results ?? []), busy: false }))}
              placeholder="Поиск в диалоге"
              placeholderTextColor={c.textMuted}
              style={[styles.searchInput, { backgroundColor: c.surface2, color: c.text }]}
            />
            <Press onPress={() => setSearch(null)} hitSlop={10}>
              <Text style={{ color: c.accent, fontWeight: '600' }}>Готово</Text>
            </Press>
          </View>
          <OfflineBanner />
          {bars}
        </>
      ) : (
        <>
          {topBar}
          <OfflineBanner />
          {bars}
        </>
      )}

      {/* Не KeyboardAvoidingView: на iOS он оставлял пустую полосу над полем после отправки
          многострочного текста. Поднимаем на высоту клавиатуры сами; без неё — отступ под
          «домашнюю» полоску, с ней — вплотную к клавиатуре. */}
      <Animated.View style={[{ flex: 1, backgroundColor: c.surface }, kbStyle]}>
        <View style={{ flex: 1, backgroundColor: c.bg }}>
          {/* фон из «Оформления» — под прозрачной лентой */}
          <ChatWallpaper />
          {/* скелетон сменяется перепиской мягко (только если чат открылся без снимка) */}
          <Animated.View style={[{ flex: 1 }, reveal]}>
          <FlatList
            ref={listRef}
            inverted
            data={rows}
            keyExtractor={(r) => (r.kind === 'day' ? r.key : (r.m.key ?? String(r.m.id)))}
            renderItem={({ item }) =>
              item.kind === 'day' ? (
                <DaySeparator label={item.label} />
              ) : (
                <MessageBubble
                  m={item.m}
                  album={item.album}
                  showSender={item.showSender}
                  joinTop={!item.head}
                  joinBottom={!item.tail}
                  highlighted={highlight !== null && rowHas(item, highlight)}
                  // пришло или отправлено в этом сеансе: появление и «щелчок» статуса (история — без анимаций)
                  animate={!!item.m.pending || liveIds.current.has(item.m.id) || fresh.current.has(item.m.id)}
                  onLongPress={onMsgLongPress}
                  onChecklist={onChecklist}
                  onOpenImage={onOpenImage}
                  onOpenVideo={onOpenVideo}
                  onOpenFile={onOpenFile}
                  onReplyPress={onJump}
                  onReact={onReact}
                  onSwipeReply={onSwipeReply}
                  leaving={leaving.has(item.m.id)}
                  selecting={selecting}
                  selected={selected.has(item.m.id)}
                  onToggleSelect={onToggleSelect}
                  onCancelUpload={onCancelUpload}
                  onCallBack={onCallBack}
                />
              )
            }
            // тот же массив между рендерами: новый на каждый рендер («печатает…», кнопка «вниз»)
            // заставлял список заново прогонять renderItem по всем смонтированным строкам
            extraData={extraData}
            onScroll={(e) => onListScroll(e.nativeEvent.contentOffset.y)}
            scrollEventThrottle={100}
            onEndReached={() => loadOlder()}
            onEndReachedThreshold={0.6}
            ListFooterComponent={loadingOlder ? <ActivityIndicator color={c.accent} style={{ margin: 12 }} /> : null}
            // без своего transform: перевёрнутый список сам разворачивает пустую заглушку (свой переворот зеркалил текст на Android)
            ListEmptyComponent={
              loaded ? (
                <View style={{ paddingTop: 80 }}>
                  <Empty icon="chatbubble-ellipses-outline" title="Сообщений пока нет" text="Напишите первым." />
                </View>
              ) : error ? (
                <View style={{ paddingTop: 80 }}>
                  <ErrorState text={error} onRetry={load} />
                </View>
              ) : (
                <MessagesSkeleton />
              )
            }
            // цель за пределами отрисованного: прыжок по оценке, затем ещё до трёх точных попыток, когда там всё отрисуется
            onScrollToIndexFailed={(info) => {
              listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
              if (jumpRetry.current++ < 3)
                setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 100);
            }}
            // читаемое не уезжает, когда снизу добавляется сообщение; у самого низа — плавно докручивает к новому
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 100 }}
            contentContainerStyle={{ paddingTop: 8, paddingBottom: 8 }}
            // по умолчанию держится ~21 экран пузырей, у каждого жест и анимация; 9 хватает на быстрый
            // скролл без пустот. Пачки поменьше — меньше рывок JS-потока, когда доезжают новые строки.
            // первая порция — на экран и чуть выше; меньше работы во время анимации перехода в чат
            // Sentry (TECNO KM4k): открытие чата 740 мс, 12 медленных кадров из 16 — первая порция меньше:
            // 8 пузырей закрывают экран 720×1600, остальные дорисуются после перехода
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            // пока экран въезжает — только видимое: достройка истории в эти 0,3 с и роняла кадры
            windowSize={settled ? 9 : 3}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          />
          </Animated.View>

          {(away || detached) && !search ? (
            <Animated.View entering={ZoomIn.springify().damping(14).stiffness(260)} exiting={ZoomOut.duration(150)} style={styles.toBottomAt}>
            <Press
              onPress={toBottom}
              hitSlop={8}
              accessibilityLabel={newCount ? `К последним сообщениям, новых ${newCount}` : 'К последним сообщениям'}
              style={[styles.toBottom, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <Ionicons name="chevron-down" size={24} color={c.text} />
              {newCount ? (
                <Animated.View key={newCount} entering={ZoomIn.springify().damping(12)} style={[styles.toBottomBadge, { backgroundColor: c.accentFill }]}>
                  <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{newCount > 99 ? '99+' : newCount}</Text>
                </Animated.View>
              ) : null}
            </Press>
            </Animated.View>
          ) : null}

          <DownloadIndicator />

          {search && search.q.trim().length >= 2 ? (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
              {search.busy ? <ActivityIndicator color={c.accent} style={{ margin: 16 }} /> : null}
              <FlatList
                data={search.results}
                keyExtractor={(m) => String(m.id)}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={!search.busy ? <Empty icon="search" title="Ничего не найдено" /> : null}
                renderItem={({ item }) => (
                  <RowPress
                    onPress={() => jumpTo(item.id)}
                    style={[styles.result, { borderBottomColor: c.border }]}
                  >
                    <Text style={{ color: c.accent, fontWeight: '600', fontSize: 13 }}>
                      {item.sender_name} · {dayLabel(item.created_at)}
                    </Text>
                    <Text style={{ color: c.text, marginTop: 2 }} numberOfLines={2}>
                      {item.content || item.attachment?.name || 'Вложение'}
                    </Text>
                  </RowPress>
                )}
              />
            </View>
          ) : null}

        </View>

        {selecting ? (
          // действия с выделенными — вместо поля ввода
          <Animated.View entering={FadeInDown.duration(180)} style={[styles.selectActions, { borderTopColor: c.border, backgroundColor: c.surface }]}>
            <Press onPress={copySelected} style={styles.selectAction} accessibilityLabel="Копировать">
              <Ionicons name="copy-outline" size={22} color={c.accent} />
              <Text style={{ color: c.text, fontSize: 12 }}>Копировать</Text>
            </Press>
            <Press
              onPress={() => {
                setForwardMany(selectedMsgs().filter((m) => !m.is_revoked && !m.pending));
                setSelected(new Set());
              }}
              style={styles.selectAction}
              accessibilityLabel="Переслать"
            >
              <Ionicons name="arrow-redo-outline" size={22} color={c.accent} />
              <Text style={{ color: c.text, fontSize: 12 }}>Переслать</Text>
            </Press>
            <Press onPress={deleteSelected} style={styles.selectAction} accessibilityLabel="Удалить">
              <Ionicons name="trash-outline" size={22} color={c.danger} />
              <Text style={{ color: c.danger, fontSize: 12 }}>Удалить</Text>
            </Press>
          </Animated.View>
        ) : !search && head ? (
          <Composer
            ref={composerRef}
            members={isGroup ? mentionMembers : undefined}
            replyTo={replyTo}
            editing={editing}
            onCancelMode={() => (setReplyTo(null), setEditing(null))}
            onSendText={sendText}
            onSendFiles={sendFiles}
            onChecklist={
              isGroup && (chat?.my_group_role === 'creator' || chat?.my_group_role === 'admin')
                ? () => router.navigate({ pathname: '/checklist', params: { chat: String(chatId) } })
                : undefined
            }
            onTyping={onTyping}
            draftKey={chatId ? `draft_${chatId}` : undefined}
            draftRev={draftRev}
            panelOpen={!!panelH}
            onTogglePanel={togglePanel}
            // клавиатура уже поднята (фокус перешёл из поиска GIF) или её нет (браузер) — keyboardDidShow не придёт
            onInputFocus={() => panelH && (Platform.OS === 'web' || KeyboardController.isVisible()) && closePanel()}
          />
        ) : null}
        {/* в полосе отступа под полем ввода — там, где была бы клавиатура */}
        {panelH && !selecting && !search && head ? (
          <Animated.View style={[styles.panel, { height: panelH }, panelStyle]}>
            <StickerPanel
              height={panelH}
              onEmoji={(e) => composerRef.current?.insert(e)}
              onSticker={onSticker}
              onGif={onGif}
              onSearchFocus={(f) => lift.set(f ? 1 : 0)}
            />
          </Animated.View>
        ) : null}
      </Animated.View>

      {/* «⋮» в шапке */}
      <FocusMenu
        visible={!!moreAnchor}
        onClose={() => setMoreAnchor(null)}
        anchor={moreAnchor}
        align="right"
        focused={
          moreAnchor ? (
            <View style={[styles.headBtn, { width: moreAnchor.width, height: moreAnchor.height }]}>
              <Ionicons name="ellipsis-vertical" size={22} color={c.text} />
            </View>
          ) : null
        }
        menu={
          <MenuCard width={240}>
            <MenuItem icon="search" label="Поиск" onPress={fromMore(() => setSearch({ q: '', results: [], busy: false }))} />
            <MenuDivider />
            <MenuItem icon={head?.is_group ? 'people-outline' : 'person-outline'} label={head?.is_group ? 'О группе' : 'Профиль'} onPress={fromMore(openInfo)} />
          </MenuCard>
        }
      />

      {/* долгое нажатие на сообщение — как в Telegram: фон размыт, сообщение в фокусе, реакции над ним, действия под ним */}
      <FocusMenu
        visible={!!menuMsg}
        onClose={closeMenu}
        anchor={menuAnchor}
        align={menuMsg?.is_own ? 'right' : 'left'}
        above={
          menuMsg && !menuMsg.is_revoked ? (
            <View style={[styles.reactBar, { backgroundColor: c.surface, borderColor: c.border }, moreEmoji && { flexWrap: 'wrap', maxWidth: Math.min(330, W - 24) }]}>
              {(moreEmoji ? [...QUICK, ...MORE_EMOJI] : quick).map((e, i) => (
                <PopIn key={e} index={i % 8}>
                <Press
                  haptic="tick"
                  scaleTo={1.28}
                  dim={1}
                  onPress={() => {
                    react(menuMsg, e);
                    closeMenu();
                  }}
                  style={[
                    styles.reactBtn,
                    menuMsg.reactions.some((r) => r.emoji === e && r.includes_me) && { backgroundColor: c.accent + '33' },
                  ]}
                >
                  <Emoji e={e} size={33} animated={!still} />
                </Press>
                </PopIn>
              ))}
              {!moreEmoji ? (
                <Press onPress={() => setMoreEmoji(true)} style={[styles.reactMore, { backgroundColor: c.surface2 }]} accessibilityLabel="Все реакции">
                  <Ionicons name="chevron-down" size={20} color={c.text} />
                </Press>
              ) : null}
            </View>
          ) : null
        }
        focused={
          menuMsg ? (
            <View pointerEvents="none">
              <MessageBubble
                m={menuMsg}
                album={albumOf(menuMsg) ?? undefined}
                // подпись автора — как у строки в ленте: в середине серии её нет, и копия с подписью
                // выходила выше рамки сообщения — низ пузыря со временем обрезался
                showSender={rows.some((r) => r.kind === 'msg' && r.m.id === menuMsg.id && r.showSender)}
                onLongPress={noop}
                onOpenImage={noop}
                onOpenVideo={noop}
                onOpenFile={noop}
                onReplyPress={noop}
                onReact={noop}
              />
            </View>
          ) : null
        }
        menu={
          // все реакции раскрыты — меню прячем, как в Telegram: иначе сетка эмодзи сжимала сообщение
          menuMsg && !moreEmoji ? (
            menuView === 'readers' ? (
              <MenuCard>
                <MenuItem icon="arrow-back" label="Назад" onPress={() => setMenuView('actions')} />
                <MenuDivider />
                {menuMsg.read_by_users?.length ? (
                  menuMsg.read_by_users.map((u) => {
                    const mem = mentionMembers.find((x) => x.id === u.id);
                    return (
                      <View key={u.id} style={styles.readerItem}>
                        <Avatar size={36} url={mem?.avatar_url} thumb={mem?.avatar_thumb_url} letter={u.name[0]} seed={u.id} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: c.text, fontSize: 16 }} numberOfLines={1}>
                            {u.name}
                          </Text>
                          <Text style={{ color: c.textMuted, fontSize: 13 }}>
                            <Ionicons name="checkmark-done" size={13} color={c.textMuted} /> прочитано
                          </Text>
                        </View>
                      </View>
                    );
                  })
                ) : (
                  <Text style={{ color: c.textMuted, padding: 18 }}>Пока никто не прочитал</Text>
                )}
              </MenuCard>
            ) : (
              <MenuCard>
                {isGroup && menuMsg.is_own && menuMsg.read_by_users && !menuMsg.is_revoked ? (
                  <>
                    <MenuItem
                      icon="checkmark-done"
                      label={readersLabel(menuMsg.read_by_users.length)}
                      onPress={() => setMenuView('readers')}
                      right={
                        <View style={{ flexDirection: 'row' }}>
                          {menuMsg.read_by_users.slice(0, 3).map((u, i) => {
                            const mem = mentionMembers.find((x) => x.id === u.id);
                            return (
                              <View key={u.id} style={{ marginLeft: i ? -10 : 0, borderRadius: 14, borderWidth: 2, borderColor: c.surface }}>
                                <Avatar size={24} url={mem?.avatar_url} thumb={mem?.avatar_thumb_url} letter={u.name[0]} seed={u.id} />
                              </View>
                            );
                          })}
                        </View>
                      }
                    />
                    <MenuDivider />
                  </>
                ) : null}
                {msgActions(menuMsg).map((a) => (
                  <MenuItem key={a.label} icon={a.icon} label={a.label} danger={a.danger} onPress={fromMenu(a.onPress)} />
                ))}
                {!menuMsg.is_revoked ? (
                  <>
                    <MenuDivider thick />
                    <MenuItem icon="checkmark-circle-outline" label="Выбрать" onPress={() => (closeMenu(), closePanel(), setSelected(new Set((albumOf(menuMsg) ?? [menuMsg]).map((x) => x.id))))} />
                  </>
                ) : null}
              </MenuCard>
            )
          ) : null
        }
      />
      <Gallery items={galleryItems} index={galleryIndex} origin={imageFrom} onClose={() => setImage(null)} actions={galleryActions} />
      <VideoModal uri={video} onClose={() => setVideo(null)} />
      <ChatPicker
        visible={!!forwardMsg || !!forwardMany}
        title={forwardMany ? `Переслать ${forwardMany.length} в…` : 'Переслать в…'}
        onPick={forwardTo}
        onClose={() => (setForwardMsg(null), setForwardMany(null))}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  header2: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 4, paddingRight: 4, height: 60, borderBottomWidth: StyleSheet.hairlineWidth },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backBadge: { position: 'absolute', top: 2, right: -2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, paddingRight: 4 },
  headBtn: { width: 42, height: 44, alignItems: 'center', justifyContent: 'center' },
  searchInput: { flex: 1, height: 40, borderRadius: 12, paddingHorizontal: 12, fontSize: 15 },
  result: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  // закреп — полоса под шапкой
  pinBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  pinLine: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  selectBar: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  selectActions: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  selectAction: { alignItems: 'center', gap: 4, minWidth: 80 },
  reactBar: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', borderRadius: 30, borderWidth: StyleSheet.hairlineWidth, padding: 6, gap: 2 },
  reactBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  reactMore: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  readerItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 10 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  toBottomAt: { position: 'absolute', right: 12, bottom: 12 },
  toBottom: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toBottomBadge: { position: 'absolute', top: -6, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
});
