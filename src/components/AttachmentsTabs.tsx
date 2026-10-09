import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ImageViewer, VideoModal, shareAttachment } from '@/components/media';
import { absUrl, api } from '@/lib/api';
import { useColors } from '@/lib/theme';
import type { ChatAttachmentItem } from '@/lib/types';

type Tab = 'media' | 'files' | 'links';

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

/** Вложения чата по категориям. path — chat-attachments/<user_id>/ или group-chat-attachments/<chat_id>/. */
export function AttachmentsTabs({ path }: { path: string }) {
  const c = useColors();
  const [items, setItems] = useState<ChatAttachmentItem[] | null>(null);
  const [tab, setTab] = useState<Tab>('media');
  const [image, setImage] = useState<ChatAttachmentItem | null>(null);
  const [video, setVideo] = useState<string | null>(null);

  useEffect(() => {
    api<{ attachments: ChatAttachmentItem[] }>(path)
      .then((r) => setItems(r.attachments))
      .catch(() => setItems([]));
  }, [path]);

  const list = (items ?? []).filter((a) =>
    tab === 'media' ? a.type === 'image' || a.type === 'video' : tab === 'links' ? a.type === 'link' : a.type === 'document' || a.type === 'other',
  );

  const share = (a: ChatAttachmentItem) =>
    shareAttachment({ url: a.url, name: a.name, type: a.type }, a.id).catch((e) => Alert.alert('Не удалось открыть файл', e.message));

  return (
    <View>
      <View style={[styles.seg, { backgroundColor: c.surface2 }]}>
        {TABS.map((t) => (
          <Pressable key={t.key} onPress={() => setTab(t.key)} style={[styles.segItem, tab === t.key && { backgroundColor: c.surface }]}>
            <Text style={{ color: tab === t.key ? c.text : c.textMuted, fontWeight: '600' }}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      {!items ? (
        <ActivityIndicator color={c.accent} style={{ margin: 24 }} />
      ) : !list.length ? (
        <Text style={{ color: c.textMuted, textAlign: 'center', margin: 24 }}>Здесь пока пусто</Text>
      ) : tab === 'media' ? (
        <View style={styles.grid}>
          {list.map((a) => (
            <Pressable key={a.id} style={styles.cell} onPress={() => (a.type === 'image' ? setImage(a) : setVideo(absUrl(a.url)))}>
              {a.type === 'image' ? (
                <Image source={{ uri: absUrl(a.url) }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' }]}>
                  <Ionicons name="play-circle" size={34} color="#fff" />
                </View>
              )}
            </Pressable>
          ))}
        </View>
      ) : (
        list.map((a) => (
          <Pressable
            key={a.id}
            onPress={() => (a.type === 'link' ? openLink(a.url) : share(a))}
            style={[styles.row, { borderBottomColor: c.border }]}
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
      <ImageViewer uri={image ? absUrl(image.url) : null} onClose={() => setImage(null)} onShare={image ? () => share(image) : undefined} />
      <VideoModal uri={video} onClose={() => setVideo(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3, marginBottom: 12 },
  segItem: { flex: 1, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  cell: { width: '32.8%', aspectRatio: 1, borderRadius: 6, overflow: 'hidden', backgroundColor: '#222' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
