import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmojiText } from '@/components/Emoji';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Press } from '@/components/Press';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Empty, ErrorState, ScreenHeader } from '@/components/ui';
import { shortWhen } from '@/lib/format';
import { openInternalLink } from '@/lib/links';
import { openChat } from '@/lib/nav';
import { loadNotices, markNoticesRead, noticeText, useNotices, type Notice } from '@/lib/notices';
import { useColors } from '@/lib/theme';

/** Колокольчик: отчёты, Академия, конференции — лентой, а не чатами. */
export default function Notices() {
  const c = useColors();
  const { items, hasMore, loaded, error } = useNotices();
  const [pulling, setPulling] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    loadNotices().then(markNoticesRead);
  }, []);
  // пришло, пока экран открыт, — уже увидели
  const newest = items[0]?.id;
  useEffect(() => {
    if (newest) markNoticesRead();
  }, [newest]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScreenHeader title="Уведомления" />
      <OfflineBanner />
      {!items.length && !loaded ? (
        error ? (
          <ErrorState text={error} onRetry={() => loadNotices()} />
        ) : (
          <ChatListSkeleton />
        )
      ) : (
        <FlatList
          data={items}
          keyExtractor={(n) => String(n.id)}
          contentContainerStyle={{ padding: 12, gap: 8, flexGrow: 1 }}
          renderItem={({ item }) => <NoticeCard n={item} />}
          ListEmptyComponent={<Empty icon="notifications-outline" title="Уведомлений пока нет" text="Здесь появятся готовые отчёты, Академия и конференции." />}
          ListFooterComponent={more ? <ActivityIndicator color={c.accent} style={{ margin: 12 }} /> : null}
          onEndReached={() => {
            if (!hasMore || more) return;
            setMore(true);
            loadNotices(true).then(markNoticesRead).finally(() => setMore(false));
          }}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={() => {
                setPulling(true);
                loadNotices().finally(() => setPulling(false));
              }}
              tintColor={c.accent}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

function NoticeCard({ n }: { n: Notice }) {
  const c = useColors();
  const text = noticeText(n.text, n.url);
  const go = () => {
    const url = n.url;
    if (url && !openInternalLink(url)) Linking.openURL(url).catch(() => {});
  };
  return (
    <View style={[styles.card, { backgroundColor: c.surface }]}>
      <View style={[styles.icon, { backgroundColor: `${c.accent}22` }]}>
        <Ionicons name="notifications" size={18} color={c.accent} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.head}>
          <Text style={{ flex: 1, color: c.text, fontSize: 15.5, fontWeight: '700' }} numberOfLines={1}>
            {n.sender}
          </Text>
          {n.is_read ? null : <View style={[styles.dot, { backgroundColor: c.accent }]} accessibilityLabel="Новое" />}
          <Text style={{ color: c.textMuted, fontSize: 12.5 }}>{shortWhen(n.created_at)}</Text>
        </View>
        {text ? <EmojiText selectable style={{ color: c.text, fontSize: 15, lineHeight: 21 }} text={text} /> : null}
        {n.url || n.file ? (
          <View style={styles.actions}>
            {n.url ? (
              <Press onPress={go} style={[styles.btn, { backgroundColor: c.accentFill }]} accessibilityRole="link">
                <Text style={{ color: '#fff', fontWeight: '700' }}>Перейти</Text>
                <Ionicons name="arrow-forward" size={15} color="#fff" />
              </Press>
            ) : null}
            {n.file ? (
              // файл открываем в переписке: там же скачивание с процентами и просмотр
              <Press onPress={() => openChat(n.chat_id, n.id)} style={[styles.btn, { backgroundColor: c.surface2, flexShrink: 1 }]} accessibilityRole="button">
                <Ionicons name="attach" size={16} color={c.accent} />
                <Text style={{ color: c.text, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                  {n.file.name}
                </Text>
              </Press>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 18 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 14, borderRadius: 18 },
});
