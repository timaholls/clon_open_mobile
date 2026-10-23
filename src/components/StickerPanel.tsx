import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bone, Skeleton } from '@/components/Skeleton';
import { Empty, ErrorState } from '@/components/ui';
import { absUrl } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { searchGifs, useStickers, type Gif, type GifPage, type Sticker } from '@/lib/compose';
import { useColors } from '@/lib/theme';

// Панель встаёт на место клавиатуры её же высоты — переключение «клавиатура ↔ панель» не двигает
// ленту и поле ввода (как в Telegram). Высоту помним с последнего показа клавиатуры (в браузере
// событий нет — там запасная).
let lastKb = 0;
KeyboardEvents.addListener('keyboardDidShow', (e) => {
  if (e.height > 150) lastKb = e.height;
});
export const panelHeight = () => lastKb || 300;

// ponytail: плоский список частых эмодзи без «недавних» и категорий — добавить, если попросят
const EMOJI = (
  '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 ' +
  '😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🫡 🤭 🫢 🤫 🤥 😶 ' +
  '😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 🤡 💩 👻 💀 👽 🤖 🎃 😺 😸 ' +
  '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 ✍️ 👀 🧠 ' +
  '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 🔥 ✨ ⭐ 🌟 💫 ⚡ 💥 💯 ✅ ❌ ❗ ❓ ⚠️ 🚀 🎉 🎊 🎁 ' +
  '🏆 🥇 🎯 💡 📌 📎 📝 📅 📞 💻 📱 💰 💸 🛒 🏠 🚗 ✈️ ☕ 🍕 🍔 🍰 🍾 🥂 🍻 🌹 🌸 🌞 🌙 ☔ ❄️ 🐶 🐱 🦊 🐻 🐼'
).split(' ');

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
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={[styles.tab, cur === t && { backgroundColor: c.surface2 }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: cur === t }}
          >
            <Text style={{ color: cur === t ? c.text : c.textMuted, fontWeight: '600' }}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {cur === 'emoji' ? <EmojiTab onPick={p.onEmoji} /> : cur === 'stickers' ? <StickersTab onPick={p.onSticker} /> : <GifTab onPick={p.onGif} onSearchFocus={p.onSearchFocus} />}
    </View>
  );
}

function EmojiTab({ onPick }: { onPick: (e: string) => void }) {
  return (
    <FlatList
      data={EMOJI}
      numColumns={8}
      keyExtractor={(e, i) => `${i}${e}`}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={styles.pad}
      renderItem={({ item }) => (
        <Pressable onPress={() => onPick(item)} style={({ pressed }) => [styles.emojiCell, { opacity: pressed ? 0.5 : 1 }]} accessibilityLabel={item}>
          <Text style={styles.emoji}>{item}</Text>
        </Pressable>
      )}
    />
  );
}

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
            <Pressable
              onPress={() => setPackId(item.id)}
              style={[styles.packBtn, item.id === pack.id && { backgroundColor: c.surface2 }]}
              accessibilityLabel={item.title}
            >
              <Image source={{ uri: absUrl(item.stickers[0].url) }} style={styles.packIcon} contentFit="contain" cachePolicy="memory-disk" />
            </Pressable>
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
          <Pressable onPress={() => onPick(item)} style={({ pressed }) => [styles.stickerCell, { opacity: pressed ? 0.6 : 1 }]} accessibilityLabel={`Стикер ${item.emoji}`}>
            <Image source={{ uri: absUrl(item.url) }} style={{ flex: 1 }} contentFit="contain" cachePolicy="memory-disk" />
          </Pressable>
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
            <Pressable onPress={() => onPick(item)} style={({ pressed }) => [styles.gifCell, { opacity: pressed ? 0.6 : 1 }]} accessibilityLabel="GIF">
              <Image source={{ uri: item.preview_url }} style={[styles.fill, { backgroundColor: c.surface2 }]} contentFit="cover" cachePolicy="memory" />
            </Pressable>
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
  emojiCell: { width: '12.5%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 28 },
  packBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  packIcon: { width: 32, height: 32 },
  stickerCell: { width: '25%', aspectRatio: 1, padding: 6 },
  gifCell: { width: '33.333%', aspectRatio: 1, padding: 2 },
  fill: { flex: 1, borderRadius: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 10, marginBottom: 6, paddingHorizontal: 12, borderRadius: 12 },
});
