import { Image } from 'expo-image';
import { memo, useEffect, useState } from 'react';
import { Linking, Pressable, Text } from 'react-native';
import { absUrl, api } from '@/lib/api';
import type { LinkPreview as Preview } from '@/lib/types';

// Превью на адрес — одно на запуск: пузыри пересоздаются при прокрутке, и без кэша каждая
// ссылка запрашивалась бы снова. Промис, а не значение — два пузыря с одной ссылкой ждут один запрос.
const cache = new Map<string, Promise<Preview | null>>();
const ready = new Map<string, Preview | null>();

function fetchPreview(url: string) {
  let p = cache.get(url);
  if (!p) {
    p = api<Preview>('/messenger/api/link-preview/', { query: { url } })
      .then((r) => (r && (r.title || r.description || r.image) ? r : null))
      .catch((e) => {
        if (e?.status === 0) cache.delete(url); // нет сети — попробуем в следующий раз
        return null; // старый сервер без эндпоинта / сайт без метаданных — просто без превью
      })
      .then((r) => {
        ready.set(url, r);
        return r;
      });
    cache.set(url, p);
  }
  return p;
}

type Props = { url: string; color: string; muted: string; accent: string; onLongPress: () => void };

export const LinkPreview = memo(function LinkPreview({ url, color, muted, accent, onLongPress }: Props) {
  const [data, setData] = useState(() => ready.get(url) ?? null);
  useEffect(() => {
    let alive = true;
    fetchPreview(url).then((r) => alive && setData(r));
    return () => {
      alive = false;
    };
  }, [url]);
  if (!data) return null;
  const image = absUrl(data.image);
  return (
    <Pressable
      onPress={() => Linking.openURL(url).catch(() => {})}
      onLongPress={onLongPress}
      delayLongPress={250}
      style={({ pressed }) => ({ borderLeftWidth: 3, borderLeftColor: accent, paddingLeft: 8, marginTop: 6, width: 240, opacity: pressed ? 0.7 : 1 })}
    >
      {data.site_name ? (
        <Text style={{ color: accent, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
          {data.site_name}
        </Text>
      ) : null}
      {data.title ? (
        <Text style={{ color, fontWeight: '600', fontSize: 14 }} numberOfLines={2}>
          {data.title}
        </Text>
      ) : null}
      {data.description ? (
        <Text style={{ color: muted, fontSize: 13, marginTop: 2 }} numberOfLines={2}>
          {data.description}
        </Text>
      ) : null}
      {/* высота фиксированная: лента не прыгает, когда картинка догрузится */}
      {image ? <Image source={image} style={{ height: 120, borderRadius: 10, marginTop: 6, backgroundColor: '#0002' }} contentFit="cover" cachePolicy="memory-disk" /> : null}
    </Pressable>
  );
});
