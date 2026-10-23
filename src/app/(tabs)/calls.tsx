import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RowsSkeleton } from '@/components/Skeleton';
import { Avatar, Button, Empty, ErrorState, IconButton } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCached } from '@/lib/cache';
import { callsAvailable, isOver, joinCall, startCall } from '@/lib/calls';
import { dayTime, fmtDuration, shortWhen } from '@/lib/format';
import { useStableCallback } from '@/lib/hooks';
import { lkUnavailable } from '@/lib/lk';
import { getServer } from '@/lib/settings';
import { useColors, type Colors } from '@/lib/theme';
import type { Call } from '@/lib/types';
import { socket } from '@/lib/ws';

const BASE = '/messenger/api/calls';
const PAGE = 30;
type Page = { calls: Call[]; has_more: boolean };
const fetchHistory = (offset: number) => api<Page>(`${BASE}/history/`, { query: { limit: PAGE, offset } });
const fetchConferences = () => api<{ conferences: Call[] }>(`${BASE}/conferences/`).then((r) => r.conferences);

/** Звонки: «Недавние» — история, «Конференции» — запланированные и идущие. */
export default function Calls() {
  const c = useColors();
  const [tab, setTab] = useState<'recent' | 'conf'>('recent');
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: c.text }]}>Звонки</Text>
        <IconButton name="add" label="Новая конференция" onPress={() => router.navigate('/new-conference')} />
      </View>
      {!callsAvailable() ? (
        <View style={[styles.note, { backgroundColor: c.surface2 }]}>
          <Ionicons name="information-circle-outline" size={20} color={c.accent} />
          <Text style={{ flex: 1, color: c.text, fontSize: 14 }}>{lkUnavailable}</Text>
        </View>
      ) : null}
      <View style={[styles.tabs, { borderBottomColor: c.border }]}>
        {(
          [
            ['recent', 'Недавние'],
            ['conf', 'Конференции'],
          ] as const
        ).map(([key, label]) => {
          const on = tab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.tab, on && { borderBottomColor: c.accent }, pressed && { opacity: 0.7 }]}
            >
              <Text style={{ color: on ? c.text : c.textMuted, fontWeight: on ? '700' : '500' }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {tab === 'recent' ? <Recent /> : <Conferences />}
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

function Recent() {
  const c = useColors();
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

  if (!data) return error ? <ErrorState text={error} onRetry={reload} /> : <RowsSkeleton count={10} avatar={46} rowStyle={styles.row} />;
  return (
    <FlatList
      data={list}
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

function Conferences() {
  const c = useColors();
  const { data, error, reload } = useCached('calls_conferences', fetchConferences, true);
  const [refreshing, setRefreshing] = useState(false);
  useLive(reload, ['call_incoming', 'call_updated', 'call_ended']);

  if (!data) return error ? <ErrorState text={error} onRetry={reload} /> : <RowsSkeleton count={4} avatar={46} rowStyle={styles.row} />;
  return (
    <FlatList
      data={data}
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginTop: 12 },
  title: { fontSize: 30, fontWeight: '800' },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: 14 },
  tabs: { flexDirection: 'row', gap: 4, paddingHorizontal: 12, marginTop: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { paddingHorizontal: 8, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  join: { height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
