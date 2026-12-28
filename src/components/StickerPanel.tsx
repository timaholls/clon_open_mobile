import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Emoji } from '@/components/Emoji';
import { Press } from '@/components/Press';
import { Bone, Skeleton } from '@/components/Skeleton';
import { Empty, ErrorState, type IconName } from '@/components/ui';
import { absUrl } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { searchGifs, useStickers, type Gif, type GifPage, type Sticker } from '@/lib/compose';
import { loadRecentEmoji, recentEmoji, rememberEmoji } from '@/lib/emoji';
import { EMOJI_GROUPS } from '@/lib/emojiData';
import { useColors } from '@/lib/theme';

// Панель встаёт на место клавиатуры её же высоты — переключение «клавиатура ↔ панель» не двигает
// ленту и поле ввода (как в Telegram). Высоту помним с последнего показа клавиатуры (в браузере
// событий нет — там запасная).
let lastKb = 0;
KeyboardEvents.addListener('keyboardDidShow', (e) => {
  if (e.height > 150) lastKb = e.height;
});
export const panelHeight = () => lastKb || 300;

// Эмодзи — рядами по 8 с заголовками групп: один плоский список, ряд известной высоты —
// переход к группе мгновенный, без прокрутки через все предыдущие.
const COLS = 8;
const CELL = 46;
const HEAD = 30;
type EmojiRow = { key: string; title: string } | { key: string; list: string[] };
const rowsOf = (title: string, list: string[]): EmojiRow[] => [
  { key: title, title },
  ...Array.from({ length: Math.ceil(list.length / COLS) }, (_, i) => ({ key: `${title}${i}`, list: list.slice(i * COLS, (i + 1) * COLS) })),
];
/** Смещения рядов: заголовок ниже ряда эмодзи. */
function offsetsOf(rows: EmojiRow[]) {
  let y = 0;
  return rows.map((r) => {
    const at = y;
    y += 'title' in r ? HEAD : CELL;
    return at;
  });
}
const GROUP_ROWS = EMOJI_GROUPS.flatMap((g) => rowsOf(g.title, g.list));

type Tab = 'emoji' | 'stickers' | 'gif';
let lastTab: Tab = 'emoji'; // при следующем открытии — та же вкладка

type Props = {
  /** по умолчанию — panelHeight() */
  height?: number;
  onEmoji: (emoji: string) => void;
  onSticker: (s: Sticker) => void;
  onGif: (g: Gif) => void;
  /** поиск GIF в фокусе — панель должна встать над клавиатурой, а не под ней */
  onSearchFocus?: (focused: boolean) => void;
};

export function StickerPanel(p: Props) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>(lastTab);
  useEffect(() => {
    lastTab = tab;
  }, [tab]);
  // вкладку GIF показываем, только когда сервер сказал, что Tenor настроен (иначе её нечем наполнить)
  const gifOn = useCached('gifs:', () => searchGifs('')).data?.enabled === true;
  const cur = tab === 'gif' && !gifOn ? 'emoji' : tab;
  const tabs: [Tab, string][] = [['emoji', 'Эмодзи'], ['stickers', 'Стикеры'], ...(gifOn ? [['gif', 'GIF'] as [Tab, string]] : [])];

  return (
    <View style={[styles.wrap, { height: p.height ?? panelHeight(), backgroundColor: c.surface, borderTopColor: c.border, paddingBottom: insets.bottom }]}>
      <View style={styles.tabs}>
        {tabs.map(([t, label]) => (
          <Press
            key={t}
            haptic="tick"
            onPress={() => setTab(t)}
            style={[styles.tab, cur === t && { backgroundColor: c.surface2 }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: cur === t }}
          >
            <Text style={{ color: cur === t ? c.text : c.textMuted, fontWeight: '600' }}>{label}</Text>
          </Press>
        ))}
      </View>
      {cur === 'emoji' ? <EmojiTab onPick={p.onEmoji} /> : cur === 'stickers' ? <StickersTab onPick={p.onSticker} /> : <GifTab onPick={p.onGif} onSearchFocus={p.onSearchFocus} />}
    </View>
  );
}

function EmojiTab({ onPick }: { onPick: (e: string) => void }) {
  const c = useColors();
  const ref = useRef<FlatList<EmojiRow>>(null);
  // недавние — на момент открытия панели: не прыгают под пальцем, пока выбирают
  const [recent, setRecent] = useState(recentEmoji);
  useEffect(() => {
    loadRecentEmoji().then((r) => r && setRecent(r));
  }, []);
  const rows = useMemo(() => (recent.length ? [...rowsOf('Недавние', recent), ...GROUP_ROWS] : GROUP_ROWS), [recent]);
  const offsets = useMemo(() => offsetsOf(rows), [rows]);
  const heads = useMemo(() => rows.flatMap((r, i) => ('title' in r ? [{ title: r.title, i }] : [])), [rows]);
  const [cur, setCur] = useState(heads[0].title);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y + HEAD;
    const h = heads.findLast((x) => offsets[x.i] <= y) ?? heads[0];
    if (h.title !== cur) setCur(h.title);
  };
  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
  };
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        ref={ref}
        data={rows}
        keyExtractor={(r) => r.key}
        getItemLayout={(_, index) => ({ index, offset: offsets[index], length: 'title' in rows[index] ? HEAD : CELL })}
        initialNumToRender={7}
        windowSize={5}
        onScroll={onScroll}
        scrollEventThrottle={64}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 6 }}
        renderItem={({ item }) => ('title' in item ? <Text style={[styles.emojiHead, { color: c.textMuted }]}>{item.title}</Text> : <EmojiCells list={item.list} onPick={pick} />)}
      />
      <View style={[styles.groups, { borderTopColor: c.border }]}>
        {heads.map((h) => (
          <Press
            key={h.title}
            haptic="tick"
            onPress={() => {
              setCur(h.title);
              ref.current?.scrollToOffset({ offset: offsets[h.i], animated: false });
            }}
            style={[styles.group, h.title === cur && { backgroundColor: c.surface2 }]}
            accessibilityRole="tab"
            accessibilityLabel={h.title}
            accessibilityState={{ selected: h.title === cur }}
          >
            <Ionicons name={(EMOJI_GROUPS.find((g) => g.title === h.title)?.icon ?? 'time-outline') as IconName} size={20} color={h.title === cur ? c.accent : c.textMuted} />
          </Press>
        ))}
      </View>
    </View>
  );
}

const EmojiCells = memo(function EmojiCells({ list, onPick }: { list: string[]; onPick: (e: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', height: CELL }}>
      {Array.from({ length: COLS }, (_, i) =>
        list[i] ? (
          <Press key={i} haptic="tick" scaleTo={1.25} dim={1} onPress={() => onPick(list[i])} style={styles.emojiCell} accessibilityLabel={list[i]}>
            <Emoji e={list[i]} size={33} />
          </Press>
        ) : (
          <View key={i} style={styles.emojiCell} />
        ),
      )}
    </View>
  );
});

function GridSkeleton({ cols }: { cols: number }) {
  return (
    <Skeleton style={[styles.pad, styles.wrapRow]}>
      {Array.from({ length: cols * 2 }, (_, i) => (
        <Bone key={i} w={`${100 / cols - 2}%` as const} r={12} style={{ aspectRatio: 1, margin: '1%' }} />
      ))}
    </Skeleton>
  );
}

function StickersTab({ onPick }: { onPick: (s: Sticker) => void }) {
  const c = useColors();
  const { data, error, reload } = useStickers();
  const [packId, setPackId] = useState<number | null>(null);
  if (!data) return error ? <ErrorState text={error} onRetry={reload} /> : <GridSkeleton cols={4} />;
  const packs = data.filter((x) => x.stickers.length);
  if (!packs.length) return <Empty icon="happy-outline" title="Стикеров пока нет" text="Наборы добавляет администратор" />;
  const pack = packs.find((x) => x.id === packId) ?? packs[0];
  return (
    <View style={{ flex: 1 }}>
      {packs.length > 1 ? (
        <FlatList
          horizontal
          data={packs}
          keyExtractor={(x) => String(x.id)}
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: 8, gap: 4 }}
          renderItem={({ item }) => (
            <Press
              onPress={() => setPackId(item.id)}
              style={[styles.packBtn, item.id === pack.id && { backgroundColor: c.surface2 }]}
              accessibilityLabel={item.title}
            >
              <Image source={{ uri: absUrl(item.stickers[0].url) }} style={styles.packIcon} contentFit="contain" cachePolicy="memory-disk" />
            </Press>
          )}
        />
      ) : null}
      <FlatList
        key={pack.id}
        data={pack.stickers}
        numColumns={4}
        keyExtractor={(s) => String(s.id)}
        contentContainerStyle={styles.pad}
        renderItem={({ item }) => (
          <Press haptic="none" onPress={() => onPick(item)} style={styles.stickerCell} accessibilityLabel={`Стикер ${item.emoji}`}>
            <Image source={{ uri: absUrl(item.url) }} style={{ flex: 1 }} contentFit="contain" cachePolicy="memory-disk" />
          </Press>
        )}
      />
    </View>
  );
}

function GifTab({ onPick, onSearchFocus }: { onPick: (g: Gif) => void; onSearchFocus?: (focused: boolean) => void }) {
  const c = useColors();
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 400); // не запрос на каждую букву
    return () => clearTimeout(t);
  }, [q]);
  const key = `gifs:${dq}`;
  const first = useCached<GifPage>(key, () => searchGifs(dq));
  // следующие страницы — только в состоянии, помечены ключом: новый поиск начинает с первой
  const [more, setMore] = useState<{ key: string; items: Gif[]; next: string | null; busy: boolean }>({ key, items: [], next: null, busy: false });
  const extra = more.key === key ? more : { key, items: [], next: null, busy: false };
  const items = [...(first.data?.results ?? []), ...extra.items];
  const next = extra.items.length ? extra.next : (first.data?.next ?? null);

  const loadMore = () => {
    if (!next || extra.busy) return;
    setMore({ ...extra, busy: true });
    searchGifs(dq, next).then(
      (r) => setMore((m) => (m.key === key ? { key, items: [...m.items, ...r.results], next: r.next, busy: false } : m)),
      () => setMore((m) => (m.key === key ? { ...m, busy: false } : m)),
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.search, { backgroundColor: c.surface2 }]}>
        <Ionicons name="search" size={16} color={c.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Поиск GIF"
          placeholderTextColor={c.textMuted}
          style={{ flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 }}
          returnKeyType="search"
          onFocus={() => onSearchFocus?.(true)}
          onBlur={() => onSearchFocus?.(false)}
        />
      </View>
      {!first.data ? (
        first.error ? <ErrorState text={first.error} onRetry={first.reload} /> : <GridSkeleton cols={3} />
      ) : !items.length ? (
        <Empty icon="search-outline" title="Ничего не нашлось" />
      ) : (
        <FlatList
          data={items}
          numColumns={3}
          keyExtractor={(g, i) => `${i}_${g.id}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.pad}
          onEndReached={loadMore}
          onEndReachedThreshold={0.6}
          ListFooterComponent={extra.busy ? <ActivityIndicator color={c.accent} style={{ margin: 12 }} /> : null}
          renderItem={({ item }) => (
            <Press haptic="none" onPress={() => onPick(item)} style={styles.gifCell} accessibilityLabel="GIF">
              <Image source={{ uri: item.preview_url }} style={[styles.fill, { backgroundColor: c.surface2 }]} contentFit="cover" cachePolicy="memory" />
            </Press>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth },
  tabs: { flexDirection: 'row', gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  tab: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14 },
  pad: { paddingHorizontal: 6, paddingBottom: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { flex: 1, height: CELL, alignItems: 'center', justifyContent: 'center' },
  emojiHead: { height: HEAD, paddingLeft: 8, paddingTop: 8, fontSize: 13, fontWeight: '600' },
  groups: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6, paddingVertical: 4 },
  group: { flex: 1, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  packBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  packIcon: { width: 32, height: 32 },
  stickerCell: { width: '25%', aspectRatio: 1, padding: 6 },
  gifCell: { width: '33.333%', aspectRatio: 1, padding: 2 },
  fill: { flex: 1, borderRadius: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 10, marginBottom: 6, paddingHorizontal: 12, borderRadius: 12 },
});
