import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DownloadIndicator, Gallery, VideoModal, shareAttachment } from '@/components/media';
import { NetImage } from '@/components/NetImage';
import { AttachmentGridSkeleton, RowsSkeleton } from '@/components/Skeleton';
import { ErrorState } from '@/components/ui';
import { absUrl, api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { fmtDuration } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { ChatAttachmentItem } from '@/lib/types';

type Tab = 'media' | 'files' | 'links';
const MEDIA_PAGE = 18;
const PAGE = 60;
const KINDS: Record<Tab, string[]> = { media: ['image', 'video'], files: ['document', 'other'], links: ['link'] };
const GAP = 3;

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

/**
 * Вложения чата по категориям. path — chat-attachments/<user_id>/ или group-chat-attachments/<chat_id>/.
 * Каждая вкладка грузит только своё (kind) и страницами по PAGE (limit/offset); more — сколько раз
 * экран долистали до низа: сетка медиа показывает по MEDIA_PAGE и дозапрашивает, когда кончится.
 * Старый сервер без kind/limit отдаёт всё разом — тогда тип фильтруем здесь, и has_more нет.
 */
export function AttachmentsTabs({ path, more = 0 }: { path: string; more?: number }) {
  const c = useColors();
  const [tab, setTab] = useState<Tab>('media');
  const key = `att_${path}_${tab}`;
  const fetchPage = (offset: number) =>
    api<{ attachments: ChatAttachmentItem[]; has_more?: boolean }>(path, { query: { kind: tab, limit: PAGE, offset } }).then((r) => ({
      items: r.attachments.filter((a) => KINDS[tab].includes(a.type)),
      hasMore: !!r.has_more,
    }));
  // на диске — вложения открываются и без сети
  const { data, error, reload, mutate } = useCached(key, () => fetchPage(0), true);
  const items = data?.items;
  const [loadingMore, setLoadingMore] = useState(false);
  const [image, setImage] = useState<ChatAttachmentItem | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  // Размер клетки — в пикселях по ширине сетки. Процент + aspectRatio в строке с переносом Yoga
  // растягивал по высоте строки (stretch), и клетки получались высотой 0: «Медиа» была пустой.
  const [gridW, setGridW] = useState(0);
  const cell = gridW ? Math.floor((gridW - 2 * GAP) / 3) : 0;
  // Смена вкладки не должна сбрасывать прокрутку экрана. Пока новая вкладка грузится (скелетон
  // появляется лишь через 180 мс), содержимое схлопывалось, ScrollView профиля прижимал прокрутку
  // к верху — и после загрузки приходилось листать обратно. Держим высоту прежней вкладки, а
  // короткой — не меньше экрана, чтобы полоса вкладок оставалась на месте.
  const { height: screenH } = useWindowDimensions();
  const [bodyH, setBodyH] = useState(0);

  const list = items ?? [];
  const limit = tab === 'media' ? MEDIA_PAGE * (more + 1) : PAGE * (more + 1);
  const shown = list.slice(0, limit);

  // показали всё загруженное, а на сервере есть ещё — следующая страница
  useEffect(() => {
    if (!data?.hasMore || loadingMore || limit < list.length) return;
    setLoadingMore(true);
    fetchPage(list.length)
      .then((r) => mutate((d) => (d ? { items: [...d.items, ...r.items.filter((x) => !d.items.some((y) => y.id === x.id))], hasMore: r.hasMore } : d)))
      .catch(() => {})
      .finally(() => setLoadingMore(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limit, data?.hasMore, list.length]);

  const photos = list.filter((a) => a.type === 'image');
  const share = (a: ChatAttachmentItem) =>
    shareAttachment({ url: a.url, name: a.name, type: a.type }, a.id).catch((e) => Alert.alert('Не удалось открыть файл', e.message));

  return (
    <View>
      {/* файл качается перед «Поделиться» — без плашки нажатие выглядело как «ничего не произошло» */}
      <DownloadIndicator />
      <View style={[styles.seg, { backgroundColor: c.surface2 }]}>
        {TABS.map((t) => (
          <Pressable
            key={t.key}
            onPress={() => setTab(t.key)}
            style={({ pressed }) => [styles.segItem, tab === t.key && { backgroundColor: c.surface }, pressed && { opacity: 0.7 }]}
          >
            <Text style={{ color: tab === t.key ? c.text : c.textMuted, fontWeight: '600' }}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={{ minHeight: Math.max(screenH - 160, !items && !error ? bodyH : 0) }} onLayout={(e) => setBodyH(e.nativeEvent.layout.height)}>
      {!items ? (
        error ? (
          <ErrorState text={error} onRetry={reload} />
        ) : tab === 'media' ? (
          <AttachmentGridSkeleton />
        ) : (
          <RowsSkeleton count={4} avatar={40} radius={12} rowStyle={[styles.row, { paddingHorizontal: 0 }]} />
        )
      ) : !list.length ? (
        <Text style={{ color: c.textMuted, textAlign: 'center', margin: 24 }}>Здесь пока пусто</Text>
      ) : tab === 'media' ? (
        <View style={styles.grid} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
          {shown.map((a) => (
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
          ))}
        </View>
      ) : (
        list.map((a) => (
          <Pressable
            key={a.id}
            unstable_pressDelay={100}
            onPress={() => (a.type === 'link' ? openLink(a.url) : share(a))}
            style={({ pressed }) => [styles.row, { borderBottomColor: c.border }, pressed && { opacity: 0.7 }]}
          >
            <View style={[styles.icon, { backgroundColor: c.accentFill }]}>
              <Ionicons name={a.type === 'link' ? 'link' : 'document-text'} size={20} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: '600' }} numberOfLines={1}>
                {a.type === 'link' ? linkOf(a.url) || a.url : a.name}
              </Text>
              <Text style={{ color: c.textMuted, fontSize: 12 }}>
                {[a.sender_name, a.created_at].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </Pressable>
        ))
      )}
      </View>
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
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3, marginBottom: 12 },
  segItem: { flex: 1, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  cell: { borderRadius: 6, overflow: 'hidden', backgroundColor: '#222' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
