import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTabBarSpace } from '@/components/GlassTabBar';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, Button, Empty, ErrorState, IconButton, LargeTitle, Segmented, useCollapsingTitle, useReveal } from '@/components/ui';
import Animated from 'react-native-reanimated';
import { useAuth } from '@/lib/auth';
import { useCached } from '@/lib/cache';
import { callsAvailable, isOver, joinCall, startCall } from '@/lib/calls';
import { dayTime, fmtDuration, shortWhen } from '@/lib/format';
import { useStableCallback } from '@/lib/hooks';
import { lkUnavailable } from '@/lib/lk';
import { getServer } from '@/lib/settings';
import { useColors, type Colors } from '@/lib/theme';
import type { Call } from '@/lib/types';
import { fetchCallHistory, fetchConferences, type CallsPage } from '@/lib/prefetch';
import { socket } from '@/lib/ws';

type Page = CallsPage;
// загрузчики — общие с прогревом при запуске (lib/prefetch): в кэше тот же вид данных
const fetchHistory = fetchCallHistory;

/** Звонки: «Недавние» — история, «Конференции» — запланированные и идущие. */
export default function Calls() {
  const c = useColors();
  const [tab, setTab] = useState<'recent' | 'conf'>('recent');
  const { onScroll, bar } = useCollapsingTitle('Звонки');
  // заголовок, подсказка и сегменты — в начале списка: уезжают с прокруткой
  const header = (
    <>
      <LargeTitle title="Звонки" right={<IconButton name="add" label="Новая конференция" onPress={() => router.navigate('/new-conference')} />} />
      {!callsAvailable() ? (
        <View style={[styles.note, { backgroundColor: c.surface2 }]}>
          <Ionicons name="information-circle-outline" size={20} color={c.accent} />
          <Text style={{ flex: 1, color: c.text, fontSize: 14 }}>{lkUnavailable}</Text>
        </View>
      ) : null}
      <View style={styles.tabs}>
        <Segmented
          items={[
            ['recent', 'Недавние'],
            ['conf', 'Конференции'],
          ] as const}
          value={tab}
          onChange={setTab}
        />
      </View>
    </>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      {tab === 'recent' ? <Recent header={header} onScroll={onScroll} /> : <Conferences header={header} onScroll={onScroll} />}
      {bar}
    </SafeAreaView>
  );
}

/** Перезагрузить при возврате на вкладку и когда звонок закончился/пришёл. */
function useLive(reload: () => unknown, types: string[]) {
  const fresh = useStableCallback(reload);
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false; // при открытии грузит сам useCached
      else fresh();
    }, [fresh]),
  );
  const key = types.join();
  useEffect(() => socket.subscribe((e) => key.split(',').includes(e?.type) && fresh()), [key, fresh]);
}

type ListProps = { header: ReactElement; onScroll: ReturnType<typeof useCollapsingTitle>['onScroll'] };

function Recent({ header, onScroll }: ListProps) {
  const c = useColors();
  const barSpace = useTabBarSpace();
  const { user } = useAuth();
  const { data, error, reload } = useCached('calls_history', () => fetchHistory(0), true);
  const [more, setMore] = useState<Page | null>(null); // следующие страницы
  const [refreshing, setRefreshing] = useState(false);
  const loading = useRef(false);

  const refresh = useCallback(() => reload().finally(() => setMore(null)), [reload]);
  useLive(refresh, ['call_ended', 'call_incoming']);

  const list = [...(data?.calls ?? []), ...(more?.calls ?? [])];
  const hasMore = more ? more.has_more : !!data?.has_more;
  const loadMore = () => {
    if (!hasMore || loading.current) return;
    loading.current = true;
    fetchHistory(list.length)
      .then((r) => setMore((m) => ({ calls: [...(m?.calls ?? []), ...r.calls], has_more: r.has_more })))
      .catch(() => {})
      .finally(() => (loading.current = false));
  };

  const reveal = useReveal(!!data);
  if (!data)
    return (
      <>
        {header}
        {error ? <ErrorState text={error} onRetry={reload} /> : <RowsSkeleton count={10} avatar={46} rowStyle={styles.row} />}
      </>
    );
  return (
    <Animated.FlatList
      style={reveal}
      onScroll={onScroll}
      scrollEventThrottle={16}
      ListHeaderComponent={header}
      data={list}
      contentContainerStyle={{ paddingBottom: barSpace }}
      keyExtractor={(x) => x.id}
      renderItem={({ item }) => <HistoryRow call={item} me={user?.id ?? 0} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.5}
      ListEmptyComponent={<Empty icon="call-outline" title="Звонков пока не было" text="Позвонить можно из чата, профиля или контактов." />}
      ListFooterComponent={hasMore ? <ActivityIndicator color={c.accent} style={{ margin: 16 }} /> : null}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.accent}
          onRefresh={() => {
            setRefreshing(true);
            refresh().finally(() => setRefreshing(false));
          }}
        />
      }
    />
  );
}

/** Собеседник личного звонка; у группы и конференции — название. */
const otherOf = (call: Call, me: number) =>
  (call.created_by.id === me && call.participants.find((p) => p.id !== me)) || call.created_by;

function historyLabel(call: Call, out: boolean) {
  if (out) return call.status === 'declined' ? 'Отклонён' : call.status === 'missed' || call.status === 'cancelled' ? 'Без ответа' : 'Исходящий';
  return call.my_state === 'missed' ? 'Пропущенный' : call.my_state === 'declined' ? 'Отклонённый' : 'Входящий';
}

const HistoryRow = memo(function HistoryRow({ call, me }: { call: Call; me: number }) {
  const c = useColors();
  const out = call.created_by.id === me;
  const missed = !out && call.my_state === 'missed';
  const direct = call.kind === 'direct';
  const other = otherOf(call, me);
  const title = direct ? other.name : call.title || (call.kind === 'conference' ? 'Конференция' : 'Групповой звонок');
  const meta = [historyLabel(call, out), call.video ? 'видео' : '', shortWhen(call.created_at), call.duration ? fmtDuration(call.duration) : '']
    .filter(Boolean)
    .join(' · ');

  // перезвонить: тем же видом звонка тому же человеку или в ту же группу
  const again = () => {
    if (direct) startCall({ user_id: other.id }, call.video, { name: other.name, avatar: other.avatar_thumb_url });
    else if (call.kind === 'group' && call.chat_id) startCall({ chat_id: call.chat_id }, call.video, { name: title });
    else if (isOver(call)) router.navigate('/new-conference');
    else if (joinCall(call.id, { name: title })) router.navigate('/call');
  };

  return (
    <Pressable onPress={again} style={({ pressed }) => [styles.row, { borderBottomColor: c.border, opacity: pressed ? 0.6 : 1 }]}>
      {direct ? (
        <Avatar size={46} url={other.avatar_thumb_url} thumb={other.avatar_thumb_url} letter={other.name[0]} seed={other.id} />
      ) : (
        <Avatar size={46} icon={call.kind === 'conference' ? 'videocam' : 'people'} />
      )}
      <View style={{ flex: 1 }}>
        <Text style={{ color: missed ? c.danger : c.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.meta}>
          <Ionicons
            name={out ? 'arrow-up' : 'arrow-down'}
            size={13}
            color={missed || (!out && call.my_state === 'declined') ? c.danger : c.accent}
            style={{ transform: [{ rotate: '45deg' }] }}
          />
          <Text style={{ color: c.textMuted, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>
            {meta}
          </Text>
        </View>
      </View>
      <Ionicons name={call.video ? 'videocam-outline' : 'call-outline'} size={22} color={c.accent} />
    </Pressable>
  );
});

function Conferences({ header, onScroll }: ListProps) {
  const c = useColors();
  const barSpace = useTabBarSpace();
  const { data, error, reload } = useCached('calls_conferences', fetchConferences, true);
  const [refreshing, setRefreshing] = useState(false);
  useLive(reload, ['call_incoming', 'call_updated', 'call_ended']);

  const reveal = useReveal(!!data);
  if (!data)
    return (
      <>
        {header}
        {error ? <ErrorState text={error} onRetry={reload} /> : <RowsSkeleton count={4} avatar={46} rowStyle={styles.row} />}
      </>
    );
  return (
    <Animated.FlatList
      style={reveal}
      onScroll={onScroll}
      scrollEventThrottle={16}
      ListHeaderComponent={header}
      data={data}
      contentContainerStyle={{ paddingBottom: barSpace }}
      keyExtractor={(x) => x.id}
      renderItem={({ item }) => <ConferenceRow call={item} c={c} />}
      ListEmptyComponent={
        <Empty icon="videocam-outline" title="Конференций нет" text="Запланируйте встречу или начните её сейчас — участникам придёт приглашение.">
          <View style={{ marginTop: 16, alignSelf: 'stretch' }}>
            <Button title="Новая конференция" onPress={() => router.navigate('/new-conference')} />
          </View>
        </Empty>
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.accent}
          onRefresh={() => {
            setRefreshing(true);
            reload().finally(() => setRefreshing(false));
          }}
        />
      }
    />
  );
}

const ConferenceRow = memo(function ConferenceRow({ call, c }: { call: Call; c: Colors }) {
  const active = call.status === 'active';
  const title = call.title || 'Конференция';
  const joined = call.participants.filter((p) => p.state === 'joined').length;
  const sub = active ? `Идёт${joined ? ` · в звонке ${joined}` : ''}` : `Начнётся ${dayTime(call.scheduled_at)}`;
  // адрес — с того сервера, к которому подключено приложение: join_url сервер строит из
  // SITE_BASE_URL, а это основной домен даже на резерве, где LiveKit и работает
  const url = `${getServer()}/messenger/calls/${call.id}/`;
  const share = () => Share.share(Platform.OS === 'ios' ? { message: title, url } : { message: `${title}\n${url}` }).catch(() => {});
  const join = () => {
    if (joinCall(call.id, { name: title })) router.navigate('/call');
  };
  return (
    <View style={[styles.row, { borderBottomColor: c.border }]}>
      <Avatar size={46} icon="videocam" />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{ color: active ? c.accent : c.textMuted, fontSize: 13 }} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <IconButton name="share-outline" label={`Поделиться ссылкой: ${title}`} onPress={share} />
      <Pressable
        onPress={join}
        accessibilityRole="button"
        accessibilityLabel={`Войти: ${title}`}
        style={({ pressed }) => [styles.join, { backgroundColor: c.accentFill, opacity: pressed ? 0.8 : 1 }]}
      >
        <Text style={{ color: c.onAccent, fontWeight: '700' }}>Войти</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: 14 },
  tabs: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  join: { height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
