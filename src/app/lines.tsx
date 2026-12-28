import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EmojiText } from '@/components/Emoji';
import { OfflineBanner } from '@/components/OfflineBanner';
import { RowPress } from '@/components/Press';
import { ChatListSkeleton } from '@/components/Skeleton';
import { Avatar, Empty, ErrorState, ScreenHeader } from '@/components/ui';
import { shortWhen } from '@/lib/format';
import { loadLines, refreshLinesSoon, useLines, type LineThread } from '@/lib/lines';
import { openChat } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import { socket } from '@/lib/ws';

/** «Чаты подразделения»: линии, на которых я сегодня по графику, и обращения в них. */
export default function Lines() {
  const c = useColors();
  const { lines, loaded, error } = useLines();
  const [pulling, setPulling] = useState(false);
  // вернулись из обращения — «ждёт ответа» могло измениться
  useFocusEffect(
    useCallback(() => {
      loadLines();
    }, []),
  );
  useEffect(() => socket.subscribe((e) => e.type === 'message_read' && refreshLinesSoon()), []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScreenHeader title="Чаты подразделения" />
      <OfflineBanner />
      {!lines.length && !loaded ? (
        error ? (
          <ErrorState text={error} onRetry={loadLines} />
        ) : (
          <ChatListSkeleton />
        )
      ) : (
        <SectionList
          sections={lines.map((l) => ({ ...l, data: l.threads }))}
          keyExtractor={(t) => String(t.chat_id)}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          renderSectionHeader={({ section: l }) => (
            <View style={styles.head}>
              <Ionicons name={l.department ? 'people' : 'storefront'} size={18} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{l.title}</Text>
                {l.department ? <Text style={{ color: c.textMuted, fontSize: 13 }}>{l.subdivision.name}</Text> : null}
              </View>
              <WaitingBadge n={l.waiting} />
            </View>
          )}
          renderItem={({ item }) => <ThreadRow t={item} />}
          renderSectionFooter={({ section: l }) => (l.threads.length ? null : <Text style={[styles.none, { color: c.textMuted }]}>Обращений пока нет</Text>)}
          ListEmptyComponent={<Empty icon="storefront-outline" title="Сегодня вы не на линии" text="Обращения в подразделение появятся здесь, когда вы на смене по графику." />}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={() => {
                setPulling(true);
                loadLines().finally(() => setPulling(false));
              }}
              tintColor={c.accent}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

/** Сколько сообщений ждёт ответа. */
function WaitingBadge({ n }: { n: number }) {
  const c = useColors();
  if (!n) return null;
  return (
    <View style={[styles.badge, { backgroundColor: c.accentFill }]} accessibilityLabel={`Ждёт ответа: ${n}`}>
      <Text style={styles.badgeText}>{n > 99 ? '99+' : n}</Text>
    </View>
  );
}

function ThreadRow({ t }: { t: LineThread }) {
  const c = useColors();
  return (
    <RowPress onPress={() => openChat(t.chat_id)} style={styles.row}>
      <Avatar size={48} url={t.client.avatar_url} thumb={t.client.avatar_thumb_url} letter={t.client.name[0]} seed={t.client.id} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.line}>
          <Text style={{ flex: 1, color: c.text, fontSize: 16.5, fontWeight: '600' }} numberOfLines={1}>
            {t.client.name}
          </Text>
          <Text style={{ color: t.waiting ? c.accent : c.textMuted, fontSize: 13 }}>{shortWhen(t.last.at)}</Text>
        </View>
        <View style={[styles.line, { marginTop: 3 }]}>
          <EmojiText style={{ flex: 1, color: c.textMuted, fontSize: 15 }} numberOfLines={1} text={`${t.last.by_staff ? `${t.last.sender}: ` : ''}${t.last.text || 'Вложение'}`.slice(0, 120)} />
          <WaitingBadge n={t.waiting} />
        </View>
      </View>
    </RowPress>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
  none: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
