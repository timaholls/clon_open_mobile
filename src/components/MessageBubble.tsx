import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { KeyboardController } from 'react-native-keyboard-controller';
import Animated, { FadeInDown, LayoutAnimationConfig, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming, ZoomIn, ZoomOut, type SharedValue } from 'react-native-reanimated';
import { ChecklistCard } from '@/components/ChecklistCard';
import { BigEmoji, EmojiInline, EmojiText, ReactionEmoji } from '@/components/Emoji';
import { LinkPreview } from '@/components/LinkPreview';
import { Press } from '@/components/Press';
import { AudioBubble } from '@/components/media';
import { NetImage } from '@/components/NetImage';
import type { Anchor } from '@/components/FocusMenu';
import { absUrl } from '@/lib/api';
import { albumLayout } from '@/lib/compose';
import type { Checklist } from '@/lib/checklists';
import { onlyEmoji } from '@/lib/emoji';
import { fmtDuration, shortUrl, timeOf } from '@/lib/format';
import { openInternalLink, parseInternalLink } from '@/lib/links';
import { tap } from '@/lib/haptics';
import { useMessageFontScale } from '@/lib/settings';
import { readCached, setCached } from '@/lib/cache';
import { motion, useColors } from '@/lib/theme';
import type { Message, MessageService } from '@/lib/types';

type Props = {
  m: Message;
  /** альбом (2–10 сообщений, m — первое): одна сетка, подпись и реакции первого, время последнего */
  album?: Message[];
  showSender: boolean;
  /** продолжение серии того же автора сверху / снизу — угол с этой стороны почти прямой */
  joinTop?: boolean;
  joinBottom?: boolean;
  highlighted?: boolean;
  /** удаляется: пузырь гаснет и сжимается, и только потом строка уходит из ленты */
  leaving?: boolean;
  /** пришло после открытия чата — появляется плавно; история — без анимации */
  animate?: boolean;
  /** anchor — где строка на экране: меню (FocusMenu) ставит её копию в фокус на то же место */
  onLongPress: (m: Message, anchor?: Anchor) => void;
  /** from — где на экране миниатюра: фото открывается из неё */
  onOpenImage: (m: Message, from?: Anchor) => void;
  onOpenVideo: (m: Message) => void;
  onOpenFile: (m: Message) => void;
  onReplyPress: (id: number) => void;
  onReact: (m: Message, emoji: string) => void;
  /** отметили пункт чек-листа — свежая карточка с сервера; нет — только просмотр */
  onChecklist?: (messageId: number, cl: Checklist) => void;
  /** свайп влево по сообщению — ответить */
  onSwipeReply?: (m: Message) => void;
  /** крестик на отправляемом файле */
  onCancelUpload?: (m: Message) => void;
  /** режим выбора сообщений: нажатие по строке — отметить, остальные жесты выключены */
  selecting?: boolean;
  selected?: boolean;
  onToggleSelect?: (m: Message) => void;
  /** ширина строки ленты, если она уже экрана (предпросмотр чата в меню) — по ней размер фото */
  rowWidth?: number;
  /** трубка в карточке звонка — перезвонить в этот чат */
  onCallBack?: (video: boolean) => void;
};

const SWIPE = 64;
/** Удержание до меню. Пузырь начинает сжиматься под пальцем раньше — видно, что держать стоит. */
const HOLD_MS = 250;
/** Сколько гаснет удаляемый пузырь (ждёт ChatView). */
export const LEAVE_MS = 170;
type Hold = { onPressIn: () => void; onPressOut: () => void };

const URL_RE = /(https?:\/\/[^\s]+)/g;
// как на сервере (упоминания): @ник в начале текста или после пробела
const MENTION_RE = /(@[A-Za-zА-Яа-яЁё0-9_.\-]{2,32})/;
const firstUrl = (text: string) => /https?:\/\/[^\s]+/.exec(text)?.[0];

/** Свои ссылки (приглашение, чат) — внутри приложения, остальные — в браузере. */
const openLink = (url: string) => {
  if (!openInternalLink(url)) Linking.openURL(url).catch(() => {});
};

/** Подсветка @упоминаний; «a@b.ru» — не упоминание (перед @ не пробел). */
function withMentions(text: string, key: number, color: string) {
  const parts = text.split(MENTION_RE);
  if (parts.length === 1) return <EmojiInline key={key} text={text} />;
  return parts.map((p, i) =>
    i % 2 && (!parts[i - 1] || /\s$/.test(parts[i - 1])) ? (
      <Text key={`${key}-${i}`} style={{ color, fontWeight: '700' }}>
        {p}
      </Text>
    ) : (
      <EmojiInline key={`${key}-${i}`} text={p} />
    ),
  );
}

// Пропорции по адресу оригинала: у старого сервера и у отправляемого файла width/height нет —
// узнаём при загрузке и помним, чтобы при прокрутке назад пузырь сразу был нужного размера.
// Хранятся и на диске: иначе после каждого перезапуска старое фото снова меняло форму, и лента прыгала.
const ratios = new Map<string, number>();
const RATIOS_KEY = 'img_ratios';
const RATIOS_MAX = 500;
let ratiosRead = false;

/** Подтянуть запомненные пропорции с диска (зовёт экран чата при открытии). */
export function loadImageRatios() {
  if (ratiosRead) return;
  ratiosRead = true;
  readCached<[string, number][]>(RATIOS_KEY).then((v) => v?.forEach(([u, r]) => ratios.has(u) || ratios.set(u, r)));
}

function rememberRatio(url: string, r: number) {
  const known = ratios.get(url);
  if (known && Math.abs(known - r) < 0.01) return; // уже знаем — диск не трогаем (картинки грузятся при каждой прокрутке)
  ratios.delete(url); // в конец — самые старые вытесняются первыми
  ratios.set(url, r);
  if (ratios.size > RATIOS_MAX) ratios.delete(ratios.keys().next().value!);
  setCached(RATIOS_KEY, [...ratios]);
}

/** GIF показываем оригиналом: его миниатюры — первый кадр в JPEG. */
const isGif = (a?: { name?: string | null; url?: string | null } | null) => /\.gif($|\?)/i.test(a?.name || a?.url || '');

/**
 * Рамка фото (и кадра видео) как в Telegram — считается ДО загрузки, поэтому лента не прыгает:
 * горизонтальное и квадратное — на всю ширину, вертикальное — до 360 в высоту. cover срезает
 * только крайние пропорции (панорама, скриншот длинной страницы).
 */
function mediaBox(ratio: number, maxW: number) {
  if (ratio >= 1) return { w: maxW, h: Math.max(120, Math.round(maxW / ratio)) };
  const h = Math.min(Math.round(maxW / ratio), 360);
  return { w: Math.min(maxW, Math.max(Math.round(h * ratio), 180)), h };
}

/** Размер шрифта эмодзи-сообщения по их числу (как в Telegram). */
const BIG_EMOJI: Record<number, number> = { 1: 76, 2: 56, 3: 46 };

/** Стикер — в квадрат 160 по своим пропорциям (размер с сервера; нет — квадрат). */
function stickerBox(w?: number | null, h?: number | null) {
  const r = w && h ? w / h : 1;
  return r >= 1 ? { width: 160, height: Math.round(160 / r) } : { width: Math.round(160 * r), height: 160 };
}

/** Фото или кадр видео до краёв пузыря; скругление даёт сам пузырь. children — кнопка «play», время. */
function ChatImage({ uris, w, h, onLoadRatio, onPress, onLongPress, hold, children }: { uris: (string | null | undefined)[]; w: number; h: number; onLoadRatio: (r: number) => void; onPress: (from: Anchor) => void; onLongPress: () => void; hold: Hold; children?: ReactNode }) {
  const ref = useRef<View>(null);
  const press = () => ref.current?.measureInWindow((x, y, width, height) => onPress({ x, y, width, height }));
  return (
    <Pressable ref={ref} {...hold} onPress={press} onLongPress={onLongPress} delayLongPress={HOLD_MS}>
      <NetImage
        uris={uris}
        style={{ width: w, height: h, backgroundColor: '#0003' }}
        contentFit="cover"
        transition={150}
        // в памяти — повторное открытие чата без серой вспышки.
        // recyclingKey нет: при подмене локального файла серверным он очищал бы картинку
        cachePolicy="memory-disk"
        onLoad={(e) => onLoadRatio(e.source.width / e.source.height)}
      />
      {children}
    </Pressable>
  );
}

// Хвостик пузыря — четверть эллипса «вырезана» из квадрата цвета пузыря: вогнутый рог у нижнего
// угла. CSS-фон одного View (как узоры обоев), без SVG.
const TAIL_W = 8;
const tailFill = (color: string, own: boolean): ViewStyle => {
  const image = `radial-gradient(ellipse ${TAIL_W + 1}px 15px at ${own ? 'right' : 'left'} top, transparent 97%, ${color} 100%)`;
  return Platform.OS === 'web' ? ({ backgroundImage: image } as object as ViewStyle) : { experimental_backgroundImage: image };
};

// onLongPress у ссылки — иначе долгое нажатие на неё открывало адрес, а не меню сообщения
function LinkedText({ text, color, linkColor, mentionColor, onLongPress }: { text: string; color: string; linkColor: string; mentionColor: string; onLongPress: () => void }) {
  const parts = text.split(URL_RE);
  const k = useMessageFontScale(); // «Оформление» → размер текста
  return (
    <Text style={{ color, fontSize: 16 * k, lineHeight: 22 * k }} selectable={false}>
      {parts.map((p, i) =>
        i % 2 ? (
          <Text key={i} style={{ color: linkColor, fontWeight: '500' }} onPress={() => openLink(p)} onLongPress={onLongPress}>
            {shortUrl(p)}
          </Text>
        ) : (
          withMentions(p, i, mentionColor)
        ),
      )}
    </Text>
  );
}

/**
 * Свайп влево — ответить (как в Telegram; вправо от края на iOS — системный «назад»).
 * Ловит только явный горизонтальный жест — вертикальная прокрутка ленты не страдает.
 */
function SwipeToReply({ enabled, onReply, color, align, held, children }: { enabled: boolean; onReply: () => void; color: string; align: 'flex-start' | 'flex-end'; held: SharedValue<number>; children: React.ReactNode }) {
  const x = useSharedValue(0);
  const fired = useSharedValue(false);
  const pan = Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX([-16, 10_000])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      x.set(Math.max(-SWIPE - 16, Math.min(0, e.translationX)));
      if (!fired.get() && x.get() <= -SWIPE) {
        fired.set(true);
        runOnJS(onReply)();
      }
    })
    .onEnd(() => {
      fired.set(false);
      x.set(withSpring(0, { damping: 20, stiffness: 260 }));
    });
  // удержание (held 0…1) и уход удалённого (1…2) — в том же стиле, что и свайп: вторая обёртка на
  // каждый пузырь замедлила бы ленту
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { scale: 1 - 0.035 * held.get() }], opacity: held.get() > 1 ? 2 - held.get() : 1 }));
  const icon = useAnimatedStyle(() => ({ opacity: Math.min(1, -x.get() / SWIPE), transform: [{ scale: Math.min(1, 0.6 - x.get() / SWIPE / 2.5) }] }));
  return (
    <GestureDetector gesture={pan}>
      <View style={{ alignSelf: 'stretch', alignItems: align }}>
        <Animated.View style={[styles.replyIcon, icon]} pointerEvents="none">
          <Ionicons name="arrow-undo" size={18} color={color} />
        </Animated.View>
        {/* на всю ширину: проценты maxWidth у пузыря считаются от неё, как раньше от строки */}
        <Animated.View style={[{ alignSelf: 'stretch', alignItems: align, transformOrigin: align === 'flex-end' ? 'right' : 'left' }, move]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

/** «18:26, 4 мин 22 сек» — длительность как на сайте (messengerCallCardHtml). */
function talkTime(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h ? `${h} ч ${m} мин` : m ? `${m} мин ${s} сек` : `${s} сек`;
}

/** Карточка звонка: «Входящий звонок ↙ 22:07, 4 мин 22 сек» и трубка — перезвонить. */
function CallCard({ s, own, time, fg, muted, accent, onCallBack }: { s: Extract<MessageService, { type: 'call' }>; own: boolean; time: string; fg: string; muted: string; accent: string; onCallBack?: (video: boolean) => void }) {
  const what = s.video ? 'видеозвонок' : 'звонок';
  const talked = s.duration > 0;
  let title: string;
  let missed = false;
  if (s.kind === 'group') {
    title = `Групповой ${what}`;
    missed = !talked;
  } else if (own) {
    title = `Исходящий ${what}`;
  } else if (talked) {
    title = `Входящий ${what}`;
  } else {
    title = s.status === 'declined' ? `Отклонённый ${what}` : `Пропущенный ${what}`;
    missed = true;
  }
  let sub = time;
  if (talked) sub += `, ${talkTime(s.duration)}`;
  else if (own && s.kind !== 'group') sub += s.status === 'declined' ? ', отклонён' : ', нет ответа';
  const out = own && s.kind !== 'group';
  return (
    <View style={styles.call}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: fg, fontWeight: '600', fontSize: 15.5 }}>{title}</Text>
        <View style={styles.callSub}>
          <Ionicons name={out ? 'arrow-up' : 'arrow-down'} size={14} color={missed ? '#ef4444' : accent} style={{ transform: [{ rotate: '45deg' }] }} />
          <Text style={{ color: muted, fontSize: 13 }}>{sub}</Text>
        </View>
      </View>
      {onCallBack ? (
        <Press onPress={() => onCallBack(s.video)} hitSlop={8} style={styles.callBtn} accessibilityLabel="Позвонить">
          <Ionicons name={s.video ? 'videocam' : 'call'} size={22} color={accent} />
        </Press>
      ) : null}
    </View>
  );
}

/** «Ирина добавил(а) Альмира» — серой плашкой по центру, без пузыря (как разделитель дня). */
function ServiceLine({ text }: { text: string }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', marginVertical: 6, paddingHorizontal: 24 }}>
      <Text style={[styles.serviceLine, { color: c.textMuted, backgroundColor: c.surface }]}>{text}</Text>
    </View>
  );
}

/** Значок статуса. live — сообщение этого сеанса: смена статуса — пружинный «щелчок»; история — без
 *  анимации (лишняя анимированная обёртка на каждом своём пузыре замедлила бы открытие чата). */
function StatusTick({ state, color, live }: { state: 'sending' | 'sent' | 'read'; color: string; live: boolean }) {
  const icon = <Ionicons name={state === 'sending' ? 'time-outline' : state === 'read' ? 'checkmark-done' : 'checkmark'} size={state === 'sending' ? 13 : 15} color={color} />;
  return live ? <LiveTick state={state}>{icon}</LiveTick> : icon;
}

function LiveTick({ state, children }: { state: string; children: ReactNode }) {
  const s = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false; // первый показ — без «щелчка»
      return;
    }
    s.set(withSequence(withTiming(0.3, { duration: 0 }), withSpring(1, { damping: 9, stiffness: 320 })));
  }, [state, s]);
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return <Animated.View style={pop}>{children}</Animated.View>;
}

const REACTION_IN = ZoomIn.springify().damping(12).stiffness(260);
const BUBBLE_IN = FadeInDown.springify().damping(20).stiffness(240);

export const MessageBubble = memo(function MessageBubble(p: Props) {
  // состав группы — отдельным компонентом: у пузыря свои хуки, ранний return их порядок сломал бы
  const s = p.m.service;
  if (s && s.type !== 'call' && !p.m.is_revoked) return <ServiceLine text={p.m.content} />;
  return <Bubble {...p} />;
});

function Bubble(p: Props) {
  const { m } = p;
  const c = useColors();
  const own = m.is_own;
  const bg = own ? c.bubbleOut : c.bubbleIn;
  const fg = own ? c.bubbleOutText : c.text;
  const muted = own ? c.bubbleOutMuted : c.textMuted;
  const a = m.attachment;
  const call = !m.is_revoked && m.service?.type === 'call' ? m.service : null;
  const url = absUrl(a?.url); // оригинал; в ленте — копия 1280 (preview_url), у неотправленного — локальный файл
  const album = p.album && p.album.length > 1 ? p.album : null;
  const sticker = !m.is_revoked && !!m.is_sticker && !!url;
  const isMedia = !m.is_revoked && !sticker && (a?.type === 'image' || a?.type === 'video') && !!url;
  const hasTail = !p.joinBottom && !isMedia;
  // 1–3 эмодзи без вложения и цитаты — крупно и без пузыря, как в Telegram
  const bigList = !m.is_revoked && !m.has_attachment && !m.reply_to ? onlyEmoji(m.content) : [];
  const big = bigList.length;
  const bare = sticker || big > 0;
  // подпись альбома — у первого, но если его отменили до отправки, она ушла со следующим
  // у чек-листа всё в карточке, а текст сообщения её повторяет
  const text = m.checklist ? '' : album ? (album.find((x) => x.content)?.content ?? '') : m.content;
  const last = album ? album[album.length - 1] : m;
  const sending = album ? album.some((x) => x.pending) : m.pending;
  // Пропорции: сервер → запомненные при загрузке → квадрат. Состояние переживает подмену
  // заглушки подтверждённым сообщением (ключ строки тот же) — рамка не меняется.
  const { width: W } = useWindowDimensions();
  const srvRatio = a?.width && a?.height ? a.width / a.height : 0;
  const [seenRatio, setSeenRatio] = useState(() => ratios.get(url) ?? 0);
  const learnRatio = (r: number) => {
    if (srvRatio || !(r > 0)) return;
    rememberRatio(url, r); // и при совпадении: после подмены заглушки адрес новый, строка может перемонтироваться
    if (Math.abs(r - (seenRatio || 1)) > 0.01) setSeenRatio(r);
  };
  // пузырь — не шире 82% строки (в режиме выбора её сужает кружок слева)
  const maxW = Math.min(270, Math.floor(((p.rowWidth ?? W) - 24 - (p.selecting ? 32 : 0)) * 0.82));
  const box = album ? { w: maxW, h: 0 } : mediaBox(srvRatio || seenRatio || 1, maxW);
  // неотправленное (id временный) — никаких действий, сервер его ещё не знает
  const rootRef = useRef<View>(null);
  const held = useSharedValue(0);
  const hold: Hold = {
    onPressIn: () => {
      if (!sending && !p.selecting) held.set(withDelay(80, withTiming(1, { duration: HOLD_MS })));
    },
    onPressOut: () => held.set(withSpring(0, motion.release)),
  };
  useEffect(() => {
    if (p.leaving) held.set(withTiming(2, { duration: LEAVE_MS }));
  }, [p.leaving, held]);
  const longPress = async () => {
    if (sending) return;
    tap(); // сразу, а не когда нарисуется меню
    // Клавиатура открыта (поле ввода держит фокус и после отправки) — сначала убрать её, а мерить
    // потом: меню закрывает клавиатуру само, лента опускается на её высоту, а меню оставалось
    // висеть над прежним местом сообщения.
    if (KeyboardController.isVisible()) await KeyboardController.dismiss();
    // меряем строку кадром позже: отступ ленты
    // под клавиатуру к этому моменту уже применён
    const node = rootRef.current as unknown as View | null;
    if (!node) return p.onLongPress(m);
    requestAnimationFrame(() => node.measureInWindow((x, y, width, height) => p.onLongPress(m, { x, y, width, height })));
  };
  const open = (fn: (m: Message) => void, x = m) => () => !x.pending && fn(x);
  const openImage = (x: Message) => (from: Anchor) => !x.pending && p.onOpenImage(x, from);
  const linkText = m.is_revoked || call ? '' : text || (a?.type === 'link' ? a.url || '' : '');
  const previewUrl = firstUrl(linkText);
  // приглашения и ссылки на чаты открываются внутри приложения — превью сайта им не нужно;
  // у фото с подписью его нет, как в Telegram: карточка (240) шире узкого пузыря
  const showPreview = !!previewUrl && !parseInternalLink(previewUrl) && !isMedia;

  // длительность видео — плашкой слева сверху, как в Telegram (сервер узнаёт её вместе с кадром)
  const durationOf = (x: Message) =>
    x.attachment?.type === 'video' && x.attachment.duration ? (
      <View style={styles.duration} pointerEvents="none">
        <Text style={styles.durationText}>{fmtDuration(x.attachment.duration)}</Text>
      </View>
    ) : null;
  const duration = durationOf(m);
  // фото/видео без подписи — время поверх снимка в тёмной плашке, как в Telegram; у стикера и крупных эмодзи — тоже
  const onMedia = isMedia && !text && !showPreview && !(!album && m.pending && m.progress !== undefined);
  const metaColor = onMedia || bare ? '#fff' : muted;
  const meta = (
    // у стикера время — плашкой под ним, а не поверх: на стикерах внизу часто надпись
    <View style={[styles.meta, onMedia && styles.metaOnMedia, (big > 0 || sticker) && styles.metaPill]}>
      {m.edited_at ? <Text style={[styles.metaText, { color: metaColor }]}>изм.</Text> : null}
      <Text style={[styles.metaText, { color: metaColor }]}>{timeOf(last.created_at)}</Text>
      {own ? (
        // часики → галочка → две галочки: у сообщений этого сеанса значок сменяется «щелчком»
        <StatusTick
          live={!!p.animate}
          state={sending ? 'sending' : last.is_read ? 'read' : 'sent'}
          color={sending ? metaColor : onMedia || bare ? '#fff' : last.is_read ? c.bubbleOutTick : muted}
        />
      ) : null}
    </View>
  );

  // цитата как в Telegram: тонированная плашка с полосой слева; цвет — 15% (hex-альфа 26).
  // У стикера пузыря нет — плашка на цвете пузыря
  const reply = m.reply_to ? (
    <Pressable
      onPress={() => p.onReplyPress(m.reply_to!.id)}
      {...hold}
      onLongPress={longPress}
      delayLongPress={HOLD_MS}
      style={[
        styles.reply,
        { borderLeftColor: own ? fg : c.accent, backgroundColor: (own ? fg : c.accent) + '26' },
        isMedia && { marginHorizontal: 8, marginTop: 8 },
        sticker && { backgroundColor: bg, maxWidth: 220, marginBottom: 4 },
      ]}
    >
      <Text style={[styles.replyName, { color: own ? fg : c.accent }]} numberOfLines={1}>
        {m.reply_to.sender_name}
      </Text>
      <EmojiText style={[styles.replyText, { color: fg }]} numberOfLines={1} text={m.reply_to.content.slice(0, 120)} />
    </Pressable>
  ) : null;

  // Альбом: ряды сетки по пропорциям (сервер → запомненные → квадрат), все ряды — во всю ширину пузыря.
  const tiles = (() => {
    if (!album) return null;
    const rows = albumLayout(
      album.map((x) => {
        const xa = x.attachment!;
        return xa.width && xa.height ? xa.width / xa.height : (ratios.get(absUrl(xa.url)) ?? 1);
      }),
      maxW,
    );
    // смещение ряда — без k++ в замыкании (React Compiler его не компилирует)
    const starts = rows.map((_, r) => rows.slice(0, r).reduce((n, row) => n + row.length, 0));
    return rows.map((row, r) => row.map((size, j) => ({ size, x: album[starts[r] + j] })));
  })();

  return (
    <Animated.View
      ref={rootRef}
      collapsable={false}
      // новое сообщение мягко въезжает снизу на пружине (лента перевёрнута дважды — направление обычное)
      entering={p.animate ? BUBBLE_IN : undefined}
      style={[styles.wrap, p.joinTop === false && { marginTop: 4 }, (p.highlighted || p.selected) && { backgroundColor: c.accent + (p.selected ? '1a' : '22') }]}
    >
      {/* кружок слева у всех, как в Telegram; условный элемент перед контентом не пересоздаёт пузырь */}
      {p.selecting ? (
        <Animated.View entering={ZoomIn.duration(160)} style={[styles.check, p.selected ? { backgroundColor: c.accentFill, borderColor: c.accentFill } : { borderColor: c.textMuted }]}>
          {p.selected ? (
            <Animated.View entering={ZoomIn.springify().damping(12).stiffness(320)}>
              <Ionicons name="checkmark" size={15} color="#fff" />
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}
      <View style={styles.content}>
      <SwipeToReply enabled={!p.selecting && !!p.onSwipeReply && !sending && !m.is_revoked} onReply={() => p.onSwipeReply?.(m)} color={c.accent} align={own ? 'flex-end' : 'flex-start'} held={held}>
      {bare ? (
        // стикер и крупные эмодзи — без пузыря; нажатие ничего не открывает, долгое — меню
        <Pressable {...hold} onLongPress={longPress} delayLongPress={HOLD_MS} style={[{ alignItems: own ? 'flex-end' : 'flex-start' }, sending && { opacity: 0.75 }]}>
          {sticker ? (
            <>
              {reply}
              <View style={stickerBox(a!.width, a!.height)}>
                <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" />
              </View>
              {meta}
            </>
          ) : (
            <>
              <BigEmoji list={bigList} size={BIG_EMOJI[big]} onLongPress={longPress} {...hold} />
              {meta}
            </>
          )}
        </Pressable>
      ) : (
      <Pressable
        {...hold}
        onLongPress={longPress}
        delayLongPress={HOLD_MS}
        style={[
          styles.bubble,
          { backgroundColor: bg },
          // входящие — мягкая тень (на Android — тонкая линия): пузырь отделён от обоев
          !own && styles.inShadow,
          // хвостик у последнего в серии — угол на его стороне прямой, хвост продолжает его
          own
            ? { borderTopRightRadius: p.joinTop ? 6 : 16, borderBottomRightRadius: p.joinBottom ? 6 : hasTail ? 0 : 16 }
            : { borderTopLeftRadius: p.joinTop ? 6 : 16, borderBottomLeftRadius: p.joinBottom ? 6 : hasTail ? 0 : 16 },
          // ширина пузыря = ширина снимка: подпись, имя и цитата переносятся внутри него
          isMedia && [styles.mediaBubble, { width: box.w }],
          sending && { opacity: 0.75 },
        ]}
      >
        {hasTail ? <View pointerEvents="none" style={[styles.tail, own ? { right: -TAIL_W } : { left: -TAIL_W }, tailFill(bg, own)]} /> : null}
        {p.showSender && !own ? (
          <Text style={[styles.sender, { color: c.accent }, isMedia && { marginHorizontal: 12, marginTop: 8 }]} numberOfLines={1}>
            {m.sender_name}
          </Text>
        ) : null}

        {reply}

        {m.is_revoked ? (
          <Text style={{ color: muted, fontStyle: 'italic' }}>Сообщение удалено</Text>
        ) : (
          <>
            {tiles ? (
              // альбом: зазор 2 px, углы срезает сам пузырь
              <View style={styles.albumGrid}>
                {tiles.map((row, i) => (
                  <View key={i} style={styles.albumRow}>
                    {row.map(({ size, x }) => {
                      const xa = x.attachment!;
                      const video = xa.type === 'video';
                      // у видео оригинал — не картинка; у неотправленного пробуем локальный файл (Android рисует кадр)
                      // GIF — только оригинал: миниатюры сервер делает статичным JPEG, и анимация пропадала
                      const uris = isGif(xa) ? [absUrl(xa.url)] : [absUrl(xa.preview_url), absUrl(xa.thumb_url), !video || x.pending ? absUrl(xa.url) : null];
                      return (
                        <ChatImage
                          key={x.key ?? x.id}
                          uris={uris}
                          w={size.w}
                          h={size.h}
                          onLoadRatio={(r) => r > 0 && rememberRatio(absUrl(xa.url), r)}
                          onPress={video ? open(p.onOpenVideo, x) : openImage(x)}
                          onLongPress={longPress}
                          hold={hold}
                        >
                          {video ? (
                            <View style={[styles.play, styles.playSmall]} pointerEvents="none">
                              <Ionicons name="play" size={20} color="#fff" style={{ marginLeft: 2 }} />
                            </View>
                          ) : null}
                          {durationOf(x)}
                          {x.pending && x.progress !== undefined ? (
                            // загрузка этого файла: проценты, крестик — отменить только его
                            <Pressable onPress={() => p.onCancelUpload?.(x)} hitSlop={8} style={styles.tileProgress} accessibilityLabel="Отменить отправку">
                              <Ionicons name="close" size={20} color="#fff" />
                              <Text style={styles.tileProgressText}>{Math.round(x.progress * 100)}%</Text>
                            </Pressable>
                          ) : null}
                        </ChatImage>
                      );
                    })}
                  </View>
                ))}
                {onMedia ? meta : null}
              </View>
            ) : null}
            {!album && a?.type === 'image' && url ? (
              // 1280 — чётко на экране 3x; 480 и оригинал — запасные (старый сервер, ошибка)
              <ChatImage uris={isGif(a) ? [url] : [absUrl(a.preview_url), absUrl(a.thumb_url), url]} w={box.w} h={box.h} onLoadRatio={learnRatio} onPress={openImage(m)} onLongPress={longPress} hold={hold}>
                {onMedia ? meta : null}
              </ChatImage>
            ) : null}
            {!album && a?.type === 'video' && url ? (
              a.preview_url || a.thumb_url ? (
                <ChatImage uris={[absUrl(a.preview_url), absUrl(a.thumb_url)]} w={box.w} h={box.h} onLoadRatio={learnRatio} onPress={open(p.onOpenVideo)} onLongPress={longPress} hold={hold}>
                  <View style={styles.play} pointerEvents="none">
                    <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
                  </View>
                  {duration}
                  {onMedia ? meta : null}
                </ChatImage>
              ) : (
                // кадра нет (сервер без ffmpeg) — тёмная заглушка с именем файла
                <Pressable onPress={open(p.onOpenVideo)} {...hold} onLongPress={longPress} delayLongPress={HOLD_MS} style={{ width: box.w, height: box.h, backgroundColor: '#111' }}>
                  <View style={styles.play} pointerEvents="none">
                    <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
                  </View>
                  {duration}
                  <Text style={styles.videoName} numberOfLines={1}>
                    {a.name}
                  </Text>
                  {onMedia ? meta : null}
                </Pressable>
              )
            ) : null}
            {a?.type === 'audio' && url ? <AudioBubble url={url} color={own ? c.accentFill : c.accent} muted={muted} /> : null}
            {(a?.type === 'document' || a?.type === 'other') && url ? (
              <Pressable onPress={open(p.onOpenFile)} {...hold} onLongPress={longPress} delayLongPress={HOLD_MS} style={styles.file}>
                <View style={[styles.fileIcon, { backgroundColor: c.accentFill }]}>
                  <Ionicons name="document-text" size={22} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: fg, fontWeight: '600' }} numberOfLines={2}>
                    {a.name}
                  </Text>
                  <Text style={{ color: muted, fontSize: 12, marginTop: 2 }}>Нажмите, чтобы открыть</Text>
                </View>
              </Pressable>
            ) : null}
            {m.checklist ? (
              <ChecklistCard cl={m.checklist} fg={fg} muted={muted} accent={own ? c.bubbleOutTick : c.accent} onChange={p.onChecklist && ((cl) => p.onChecklist!(m.id, cl))} onLongPress={longPress} />
            ) : null}
            {call ? (
              <CallCard s={call} own={own} time={timeOf(m.created_at)} fg={fg} muted={muted} accent={own ? fg : c.accent} onCallBack={p.onCallBack} />
            ) : text ? (
              <View style={isMedia ? { paddingHorizontal: 12, paddingTop: 6 } : undefined}>
                <LinkedText text={text} color={fg} linkColor={own ? fg : c.accent} mentionColor={own ? fg : c.accent} onLongPress={longPress} />
              </View>
            ) : a?.type === 'link' && a.url ? (
              <LinkedText text={a.url} color={fg} linkColor={own ? fg : c.accent} mentionColor={own ? fg : c.accent} onLongPress={longPress} />
            ) : null}
            {showPreview ? <LinkPreview url={previewUrl!} color={fg} muted={muted} accent={own ? fg : c.accent} onLongPress={longPress} /> : null}
          </>
        )}
        {!album && m.pending && m.progress !== undefined ? (
          // загрузка файла: проценты и отмена
          // у фото minWidth не нужен (и не влез бы в узкий вертикальный снимок): ширину задаёт снимок
          <View style={[styles.upload, isMedia && { marginHorizontal: 12, minWidth: 0 }]}>
            <View style={[styles.uploadTrack, { backgroundColor: muted }]}>
              <View style={{ width: `${Math.round(m.progress * 100)}%`, height: '100%', backgroundColor: own ? fg : c.accent }} />
            </View>
            <Text style={{ color: muted, fontSize: 12, width: 36, textAlign: 'right' }}>{Math.round(m.progress * 100)}%</Text>
            <Pressable onPress={() => p.onCancelUpload?.(m)} hitSlop={10} accessibilityLabel="Отменить отправку">
              <Ionicons name="close-circle" size={20} color={muted} />
            </Pressable>
          </View>
        ) : null}
        {/* у звонка время уже в карточке */}
        {onMedia || call ? null : <View style={isMedia ? { paddingHorizontal: 12, paddingBottom: 6 } : undefined}>{meta}</View>}
      </Pressable>
      )}

      {/* у истории появление пропускаем: анимируется только то, что добавилось при открытом чате */}
      <LayoutAnimationConfig skipEntering>
      {m.reactions?.length ? (
        <View style={[styles.reactions, own ? { justifyContent: 'flex-end' } : null]}>
          {m.reactions.map((r) => (
            <Animated.View key={r.emoji} entering={REACTION_IN} exiting={ZoomOut.duration(120)}>
              <Press
                haptic="tick"
                scaleTo={0.88}
                dim={1}
                onPress={() => p.onReact(m, r.emoji)}
                style={[styles.chip, { backgroundColor: r.includes_me ? c.accentFill : c.surface2, borderColor: r.includes_me ? c.accentFill : c.border }]}
                accessibilityLabel={`Реакция ${r.emoji}, ${r.count}`}
              >
                <ReactionEmoji key={String(r.includes_me)} messageId={m.id} e={r.emoji} size={19} />
                <Text style={{ color: r.includes_me ? '#fff' : c.text, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{r.count}</Text>
              </Press>
            </Animated.View>
          ))}
        </View>
      ) : null}
      </LayoutAnimationConfig>
      </SwipeToReply>
      </View>
      {/* поверх всей строки: в режиме выбора нажатие только отмечает — без открытия фото, ссылок и меню */}
      {p.selecting ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => p.onToggleSelect?.(m)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !!p.selected }}
          accessibilityLabel="Выбрать сообщение"
        />
      ) : null}
    </Animated.View>
  );
}

export function DaySeparator({ label }: { label: string }) {
  const c = useColors();
  return (
    // плашка дня — полупрозрачная капсула поверх обоев
    <View style={{ alignItems: 'center', marginVertical: 10 }}>
      <Text style={{ color: c.text, fontSize: 12.5, fontWeight: '600', backgroundColor: c.glass, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 2, borderRadius: 8 },
  content: { flex: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  bubble: { maxWidth: '82%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16 },
  tail: { position: 'absolute', bottom: 0, width: TAIL_W, height: 14 },
  // Android рисует размытую тень заново на каждом кадре прокрутки и у каждого пузыря — там тонкая линия
  inShadow:
    Platform.OS === 'android'
      ? { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0, 0, 0, 0.12)' }
      : { boxShadow: '0 1px 1.5px rgba(0, 0, 0, 0.14)' },
  sender: { fontSize: 14.5, fontWeight: '700', marginBottom: 2 },
  reply: { borderLeftWidth: 3, borderRadius: 6, paddingVertical: 5, paddingHorizontal: 8, marginBottom: 6 },
  replyName: { fontSize: 14.5, fontWeight: '600', lineHeight: 19 },
  replyText: { fontSize: 14.5, lineHeight: 19 },
  // фото и видео до краёв: отступов нет, углы срезает сам пузырь
  mediaBubble: { paddingHorizontal: 0, paddingVertical: 0, overflow: 'hidden' },
  play: {
    position: 'absolute', top: '50%', left: '50%', width: 52, height: 52, marginTop: -26, marginLeft: -26,
    borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center',
  },
  videoName: { position: 'absolute', bottom: 10, left: 12, right: 80, color: '#fff', fontSize: 12 },
  duration: { position: 'absolute', left: 8, top: 8, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.45)' },
  durationText: { color: '#fff', fontSize: 12, fontVariant: ['tabular-nums'] },
  // под крупными эмодзи — та же плашка, но в потоке, справа
  metaPill: { alignSelf: 'flex-end', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.4)' },
  albumGrid: { gap: 2 },
  albumRow: { flexDirection: 'row', gap: 2 },
  playSmall: { width: 40, height: 40, marginTop: -20, marginLeft: -20, borderRadius: 20 },
  tileProgress: {
    position: 'absolute', top: '50%', left: '50%', width: 52, height: 52, marginTop: -26, marginLeft: -26,
    borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center',
  },
  tileProgressText: { color: '#fff', fontSize: 10, fontVariant: ['tabular-nums'] },
  metaOnMedia: {
    position: 'absolute', right: 8, bottom: 8, marginTop: 0, paddingHorizontal: 7, paddingVertical: 2,
    borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.45)',
  },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 200, maxWidth: 260 },
  call: { flexDirection: 'row', alignItems: 'center', gap: 14, minWidth: 210, paddingVertical: 2 },
  callSub: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  callBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  serviceLine: { fontSize: 12.5, lineHeight: 17, textAlign: 'center', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  fileIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  replyIcon: { position: 'absolute', right: 4, top: 0, bottom: 0, justifyContent: 'center' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, minWidth: 180 },
  uploadTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden', opacity: 0.6 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  metaText: { fontSize: 11 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4, maxWidth: '82%' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
});
