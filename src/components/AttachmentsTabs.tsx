import { Ionicons } from '@expo/vector-icons';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, FlatList, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DownloadIndicator, Gallery, VideoModal, shareAttachment } from '@/components/media';
import { NetImage } from '@/components/NetImage';
import { AttachmentGridSkeleton, RowsSkeleton } from '@/components/Skeleton';
import { ErrorState } from '@/components/ui';
import { absUrl, api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { openChat } from '@/lib/nav';
import { fmtDuration } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { ChatAttachmentItem } from '@/lib/types';

type Tab = 'media' | 'files' | 'links' | 'groups';
const MEDIA_PAGE = 18;
const PAGE = 60;
const KINDS: Record<Exclude<Tab, 'groups'>, string[]> = { media: ['image', 'video'], files: ['document', 'other'], links: ['link'] };
const GAP = 2;

// у ссылок сервер кладёт в url весь текст сообщения — достаём саму ссылку
const linkOf = (text: string) => /https?:\/\/\S+/.exec(text || '')?.[0] ?? '';
const openLink = (text: string) => {
  const u = linkOf(text);
  if (u) Linking.openURL(u).catch(() => Alert.alert('Не удалось открыть ссылку', u));
};
const TABS: { key: Tab; label: string }[] = [
  { key: 'media', label: 'Медиа' },
  { key: 'files', label: 'Файлы' },
  { key: 'links', label: 'Ссылки' },
];

type Group = { id: number; title: string };
type Line = { key: string; cells: ChatAttachmentItem[] } | { key: string; item: ChatAttachmentItem } | { key: string; group: Group };
const PAD = 16;
const NO_ITEMS: ChatAttachmentItem[] = []; // вкладка «Группы»: постоянный пустой список, а не новый на каждый рендер

/**
 * Вложения чата по категориям — и сам прокручиваемый экран профиля: header (аватар, кнопки,
 * участники…) и footer встают шапкой и низом виртуализированного списка. Раньше всё лежало в
 * ScrollView, и каждая догруженная порция медиа оставалась смонтированной: после сотен миниатюр
 * экран листался рывками. Теперь медиа — ряды по 3, рисуются только видимые.
 * path — chat-attachments/<user_id>/ или group-chat-attachments/<chat_id>/.
 * Каждая вкладка грузит только своё (kind) и страницами по PAGE (limit/offset); долистали до низа —
 * показываем следующую порцию и дозапрашиваем, когда загруженное кончится.
 * Старый сервер без kind/limit отдаёт всё разом — тогда тип фильтруем здесь, и has_more нет.
 */
export function AttachmentsTabs({ path, header, footer, groups }: { path: string; header?: ReactNode; footer?: ReactNode; groups?: Group[] }) {
  const c = useColors();
  const [tab, setTab] = useState<Tab>('media');
  const [more, setMore] = useState(0);
  // вкладка «Группы» — общие группы из профиля, без запроса
  const kind = tab === 'groups' ? null : tab;
  const fetchPage = (offset: number) =>
    api<{ attachments: ChatAttachmentItem[]; has_more?: boolean }>(path, { query: { kind: kind!, limit: PAGE, offset } }).then((r) => ({
      items: r.attachments.filter((a) => KINDS[kind!].includes(a.type)),
      hasMore: !!r.has_more,
    }));
  // на диске — вложения открываются и без сети
  const { data, error, reload, mutate } = useCached(kind ? `att_${path}_${kind}` : null, () => fetchPage(0), true);
  const items = kind ? data?.items : NO_ITEMS;
  const [loadingMore, setLoadingMore] = useState(false);
  const [image, setImage] = useState<ChatAttachmentItem | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  // Размер клетки — в пикселях по ширине списка. Процент + aspectRatio в строке с переносом Yoga
  // растягивал по высоте строки (stretch), и клетки получались высотой 0: «Медиа» была пустой.
  const [listW, setListW] = useState(0);
  // медиа — до краёв экрана, как в Telegram: клетка — треть всей ширины
  const cell = listW ? Math.floor((listW - 2 * GAP) / 3) : 0;
  // Смена вкладки не должна сбрасывать прокрутку экрана. Пока новая вкладка грузится (скелетон
  // появляется лишь через 180 мс), содержимое схлопывалось и прокрутку прижимало к верху — после
  // загрузки приходилось листать обратно. Держим высоту прежней вкладки, а короткой — не меньше
  // экрана, чтобы полоса вкладок оставалась на месте.
  const { height: screenH } = useWindowDimensions();
  const headerH = useRef(0);
  const [bodyH, setBodyH] = useState(0);

  const list = items ?? [];
  const limit = tab === 'media' ? MEDIA_PAGE * (more + 1) : PAGE * (more + 1);
  const lines = useMemo<Line[]>(() => {
    if (tab === 'groups') return (groups ?? []).map((g) => ({ key: `g${g.id}`, group: g }));
    const shown = (items ?? []).slice(0, limit);
    if (tab !== 'media') return shown.map((a) => ({ key: String(a.id), item: a }));
    const out: Line[] = [];
    for (let i = 0; i < shown.length; i += 3) out.push({ key: String(shown[i].id), cells: shown.slice(i, i + 3) });
    return out;
  }, [tab, items, limit, groups]);

  // показали всё загруженное, а на сервере есть ещё — следующая страница
  const loadMore = useEffectEvent(() => {
    if (loadingMore) return;
    setLoadingMore(true);
    fetchPage(list.length)
      .then((r) => mutate((d) => (d ? { items: [...d.items, ...r.items.filter((x) => !d.items.some((y) => y.id === x.id))], hasMore: r.hasMore } : d)))
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  });
  useEffect(() => {
    if (data?.hasMore && limit >= list.length) loadMore();
  }, [limit, data?.hasMore, list.length]);

  const photos = list.filter((a) => a.type === 'image');
  const share = (a: ChatAttachmentItem) =>
    shareAttachment({ url: a.url, name: a.name, type: a.type }, a.id).catch((e) => Alert.alert('Не удалось открыть файл', e.message));

  const renderCell = (a: ChatAttachmentItem) => (
    <Pressable
      key={a.id}
      unstable_pressDelay={100}
      style={({ pressed }) => [styles.cell, { width: cell, height: cell }, pressed && { opacity: 0.7 }]}
      onPress={() => (a.type === 'image' ? setImage(a) : setVideo(absUrl(a.url)))}
    >
      {a.type === 'image' ? (
        <NetImage uris={[absUrl(a.thumb_url), absUrl(a.url)]} style={StyleSheet.absoluteFill} contentFit="cover" priority="low" transition={120} />
      ) : (
        // видео: кадр с сервера (если ffmpeg там есть) и значок «play» поверх
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' }]}>
          {a.thumb_url ? <NetImage uris={[absUrl(a.thumb_url)]} style={StyleSheet.absoluteFill} contentFit="cover" priority="low" /> : null}
          <Ionicons name="play-circle" size={34} color="#fff" />
          {a.duration ? <Text style={styles.duration}>{fmtDuration(a.duration)}</Text> : null}
        </View>
      )}
    </Pressable>
  );

  const renderLine = ({ item: line }: { item: Line }) =>
    'group' in line ? (
      <Pressable
        unstable_pressDelay={100}
        onPress={() => openChat(line.group.id)}
        style={({ pressed }) => [styles.row, { borderBottomColor: c.border }, pressed && { opacity: 0.7 }]}
      >
        <View style={[styles.icon, { backgroundColor: c.accentFill }]}>
          <Ionicons name="people" size={20} color="#fff" />
        </View>
        <Text style={{ color: c.text, fontWeight: '600', flex: 1 }} numberOfLines={1}>
          {line.group.title}
        </Text>
        <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
      </Pressable>
    ) : 'cells' in line ? (
      <View style={styles.gridRow}>{line.cells.map(renderCell)}</View>
    ) : (
      <Pressable
        unstable_pressDelay={100}
        onPress={() => (line.item.type === 'link' ? openLink(line.item.url) : share(line.item))}
        style={({ pressed }) => [styles.row, { borderBottomColor: c.border }, pressed && { opacity: 0.7 }]}
      >
        <View style={[styles.icon, { backgroundColor: c.accentFill }]}>
          <Ionicons name={line.item.type === 'link' ? 'link' : 'document-text'} size={20} color="#fff" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontWeight: '600' }} numberOfLines={1}>
            {line.item.type === 'link' ? linkOf(line.item.url) || line.item.url : line.item.name}
          </Text>
          <Text style={{ color: c.textMuted, fontSize: 12 }}>{[line.item.sender_name, line.item.created_at].filter(Boolean).join(' · ')}</Text>
        </View>
      </Pressable>
    );

  return (
    <View style={{ flex: 1 }}>
      {/* файл качается перед «Поделиться» — без плашки нажатие выглядело как «ничего не произошло» */}
      <DownloadIndicator />
      <FlatList
        data={items ? lines : []}
        keyExtractor={(l) => l.key}
        renderItem={renderLine}
        extraData={cell}
        onLayout={(e) => setListW(e.nativeEvent.layout.width)}
        contentContainerStyle={{ padding: PAD, paddingBottom: 40 }}
        onContentSizeChange={(_w, h) => {
          if (items?.length) setBodyH(h - headerH.current);
        }}
        // следующая порция из загруженного; загруженное кончилось — страницу с сервера просит эффект выше
        onEndReached={() => {
          if (limit < list.length) setMore((n) => n + 1);
        }}
        onEndReachedThreshold={0.8}
        initialNumToRender={8}
        windowSize={7}
        ListHeaderComponent={
          <View onLayout={(e) => (headerH.current = e.nativeEvent.layout.height)}>
            {header}
            <View style={[styles.seg, { backgroundColor: c.surface, borderColor: c.border }]}>
              {[...TABS, ...(groups?.length ? [{ key: 'groups' as Tab, label: 'Группы' }] : [])].map((t) => (
                <Pressable
                  key={t.key}
                  onPress={() => {
                    setTab(t.key);
                    setMore(0);
                  }}
                  style={({ pressed }) => [styles.segItem, tab === t.key && { backgroundColor: c.surface2 }, pressed && { opacity: 0.7 }]}
                >
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: tab === t.key ? '600' : '500' }} numberOfLines={1}>
                    {t.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={{ minHeight: Math.max(screenH - 160, !items && !error ? bodyH : 0) }}>
            {!items ? (
              error ? (
                <ErrorState text={error} onRetry={reload} />
              ) : tab === 'media' ? (
                <AttachmentGridSkeleton />
              ) : (
                <RowsSkeleton count={4} avatar={40} radius={12} rowStyle={[styles.row, { paddingHorizontal: 0 }]} />
              )
            ) : (
              <Text style={{ color: c.textMuted, textAlign: 'center', margin: 24 }}>Здесь пока пусто</Text>
            )}
          </View>
        }
        ListFooterComponent={
          <>
            {loadingMore ? <ActivityIndicator color={c.accent} style={{ margin: 12 }} /> : null}
            {footer}
          </>
        }
      />
      {/* все фото вкладки — листаются влево-вправо от открытого */}
      <Gallery
        items={photos.map((a) => ({ id: a.id, uri: absUrl(a.url), thumb: absUrl(a.thumb_url) || null }))}
        index={image ? Math.max(0, photos.findIndex((a) => a.id === image.id)) : null}
        onClose={() => setImage(null)}
        actions={[
          {
            label: 'Сохранить или поделиться',
            icon: 'share-outline',
            onPress: (g) => {
              const a = photos.find((x) => x.id === g.id);
              if (a) share(a);
            },
          },
        ]}
      />
      <VideoModal uri={video} onClose={() => setVideo(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  // длительность видео в клетке — в углу, как в Telegram
  duration: { position: 'absolute', left: 4, bottom: 4, color: '#fff', fontSize: 11, fontVariant: ['tabular-nums'], backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 5, borderRadius: 6, overflow: 'hidden' },
  seg: { flexDirection: 'row', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, padding: 4, marginBottom: 12 },
  segItem: { flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  // сетка выходит за поля списка — до краёв экрана
  gridRow: { flexDirection: 'row', gap: GAP, marginBottom: GAP, marginHorizontal: -PAD },
  cell: { overflow: 'hidden', backgroundColor: '#222' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
