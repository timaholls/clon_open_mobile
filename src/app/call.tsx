import { Ionicons } from '@expo/vector-icons';
import { useKeepAwake } from 'expo-keep-awake';
import { router, useNavigation } from 'expo-router';
import { memo, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Alert, Modal, Platform, ScrollView, Share, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Press } from '@/components/Press';
import { CallChat, CallNotes } from '@/components/CallChat';
import { CALL_BG, CALL_RED, CallStage, RoundButton, callStatus, useCallClock } from '@/components/CallHost';
import { Avatar, Button, ScreenHeader, Sheet, type SheetAction } from '@/components/ui';
import { UserList } from '@/components/UserPicker';
import {
  callFace,
  endForAll,
  flipCamera,
  getMyCallId,
  hangup,
  invite,
  isHost,
  toggleCamera,
  toggleMute,
  toggleSpeaker,
  useCall,
  type CallState,
  type Tile,
} from '@/lib/calls';
import { decideGuest, useCallRoom } from '@/lib/callRoom';
import { VideoView } from '@/lib/lk';
import { useColors } from '@/lib/theme';
import type { Call, CallMemberState, UserShort } from '@/lib/types';

const native = Platform.OS !== 'web'; // в браузере выход звука и камеру выбирает система
const GAP = 6;

/** Экран звонка: вызов, подключение, разговор (аудио — аватар, видео/группа — сетка), итог. */
export default function CallScreen() {
  const call = useCall();
  const navigation = useNavigation();
  const clock = useCallClock(call.startedAt);
  const [people, setPeople] = useState(false);
  const [chat, setChat] = useState(false);
  const { unread } = useCallRoom();
  const insets = useSafeAreaInsets();
  // пока открыт звонок, экран не гаснет (видео, таймер)
  useKeepAwake('call', { suppressDeactivateWarnings: true });

  // звонок закончился (или экран открыли без звонка) — закрываемся
  useEffect(() => {
    if (call.phase !== 'idle' || !navigation.isFocused()) return;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [call.phase, navigation]);

  if (call.phase === 'idle') return <View style={{ flex: 1, backgroundColor: CALL_BG }} />;
  const c = call.call;
  const face = callFace(call);
  const status = callStatus(call, clock);
  const live = call.phase !== 'ended';
  const group = !!c && c.kind !== 'direct';
  const remotes = call.tiles.filter((t) => !t.local);
  const me = call.tiles.find((t) => t.local);
  const videoMode = live && (group || !!me?.video || remotes.some((t) => t.video));

  const minimize = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const top = (
    <>
      <TopButton icon="chevron-down" label="Свернуть звонок" onPress={minimize} />
      <View style={{ flex: 1 }} />
      {group && live ? <TopButton icon="chatbubble-ellipses" label={unread ? `Чат звонка, новых ${unread}` : 'Чат звонка'} badge={unread} onPress={() => setChat(true)} /> : null}
      {group && live ? <View style={{ width: 8 }} /> : null}
      {group && live ? <TopButton icon="people" label="Участники" badge={remotes.length + 1} onPress={() => setPeople(true)} /> : null}
    </>
  );

  const controls = live ? (
    videoMode ? (
      <>
        <RoundButton size={56} icon={call.camera ? 'videocam' : 'videocam-off'} label="Камера" active={call.camera} onPress={toggleCamera} />
        {native && call.camera ? <RoundButton size={56} icon="camera-reverse" label="Повернуть" onPress={flipCamera} /> : null}
        <RoundButton size={56} icon={call.muted ? 'mic-off' : 'mic'} label={call.muted ? 'Без звука' : 'Микрофон'} active={call.muted} onPress={toggleMute} />
        {native ? <RoundButton size={56} icon="volume-high" label="Динамик" active={call.speaker} onPress={toggleSpeaker} /> : null}
        <RoundButton size={56} icon="call" rotate label="Выйти" bg={CALL_RED} onPress={() => hangup()} />
      </>
    ) : (
      <>
        {native ? <RoundButton icon="volume-high" label="Динамик" active={call.speaker} onPress={toggleSpeaker} /> : null}
        <RoundButton icon="videocam" label="Видео" onPress={toggleCamera} />
        <RoundButton icon={call.muted ? 'mic-off' : 'mic'} label={call.muted ? 'Без звука' : 'Микрофон'} active={call.muted} onPress={toggleMute} />
        <RoundButton icon="call" rotate label="Завершить" bg={CALL_RED} onPress={() => hangup()} />
      </>
    )
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: CALL_BG }}>
      {videoMode ? (
        <VideoLayout call={call} title={face.name} status={status} top={top} remotes={remotes} me={me} controls={controls} />
      ) : (
        <CallStage face={face} status={status} ringing={call.phase === 'outgoing'} top={live ? top : null}>
          {controls}
        </CallStage>
      )}
      {call.reconnecting ? <Reconnecting /> : null}
      {group && live ? <CallNotes top={insets.top + 58} onOpenChat={() => setChat(true)} /> : null}
      {c && group ? <CallChat visible={chat && live} myId={getMyCallId()} onClose={() => setChat(false)} /> : null}
      {c && group ? <People guests={remotes.filter((t) => t.key.startsWith('guest-'))} call={c} visible={people} onClose={() => setPeople(false)} /> : null}
    </View>
  );
}

function VideoLayout({
  call,
  title,
  status,
  top,
  remotes,
  me,
  controls,
}: {
  call: CallState;
  title: string;
  status: string;
  top: ReactNode;
  remotes: Tile[];
  me?: Tile;
  controls: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const group = call.call?.kind !== 'direct';
  return (
    <View style={{ flex: 1, paddingTop: insets.top + 4, paddingBottom: insets.bottom + 16 }}>
      <View style={styles.topRow}>
        {top}
        <View style={styles.titleBox} pointerEvents="none">
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {status}
          </Text>
        </View>
      </View>
      <View style={{ flex: 1, marginVertical: 8, marginHorizontal: group ? GAP : 0 }}>
        {remotes.length ? (
          <Grid tiles={remotes} />
        ) : (
          <View style={styles.waiting}>
            <Ionicons name="people-outline" size={40} color="rgba(255,255,255,0.6)" />
            <Text style={styles.sub}>{call.phase === 'connected' ? 'Пока никого — пригласите участников' : status}</Text>
          </View>
        )}
        {/* я — маленьким окном поверх (zOrder 1: на Android видео рисуется своим слоем) */}
        {me?.video ? <VideoView trackRef={me.video} mirror={call.front} zOrder={1} style={styles.pip} /> : null}
      </View>
      <View style={styles.controls}>{controls}</View>
    </View>
  );
}

/** Плитки участников: 1–2 столбиком на весь экран, дальше по два в ряд, больше трёх рядов — прокрутка. */
function Grid({ tiles }: { tiles: Tile[] }) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const n = tiles.length;
  const cols = n <= 2 ? 1 : 2;
  const rows = Math.ceil(n / cols);
  const w = (box.width - GAP * (cols - 1)) / cols;
  const h = Math.max(150, (box.height - GAP * (Math.min(rows, 3) - 1)) / Math.min(rows, 3));
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {box.width ? (
        <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
          {tiles.map((t) => (
            <TileView key={t.key} t={t} style={{ width: w, height: h }} />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const TileView = memo(function TileView({ t, style }: { t: Tile; style: ViewStyle }) {
  return (
    <View style={[styles.tile, style, { borderColor: t.speaking ? '#22c55e' : 'transparent' }]}>
      {t.video ? (
        <VideoView trackRef={t.video} style={StyleSheet.absoluteFill} />
      ) : (
        <View style={styles.tileCenter}>
          <Avatar size={76} url={t.avatar} thumb={t.avatar} letter={t.name[0]} seed={t.id} />
        </View>
      )}
      <View style={styles.tileLabel}>
        {!t.micOn ? <Ionicons name="mic-off" size={13} color="#fff" accessibilityLabel="Микрофон выключен" /> : null}
        <Text style={styles.tileName} numberOfLines={1}>
          {t.name}
        </Text>
      </View>
    </View>
  );
});

function TopButton({ icon, label, badge, onPress }: { icon: ComponentProps<typeof Ionicons>['name']; label: string; badge?: number; onPress: () => void }) {
  return (
    <Press onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={styles.topBtn}>
      <Ionicons name={icon} size={22} color="#fff" />
      {badge ? <Text style={styles.topBadge}>{badge}</Text> : null}
    </Press>
  );
}

function Reconnecting() {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={[styles.banner, { top: insets.top + 54 }]}>
      <Ionicons name="cloud-offline-outline" size={15} color="#fff" />
      <Text style={styles.bannerText}>Переподключение…</Text>
    </View>
  );
}

const STATE: Record<CallMemberState, string> = {
  joined: 'в звонке',
  invited: 'вызываем…',
  declined: 'отклонил(а)',
  missed: 'не ответил(а)',
  left: 'вышел(а)',
};

/** Участники группового звонка/конференции: кто в звонке, пригласить, завершить для всех. */
function People({ call, guests, visible, onClose }: { call: Call; guests: Tile[]; visible: boolean; onClose: () => void }) {
  const c = useColors();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const inCall = useMemo(() => new Set(call.participants.map((p) => p.id)), [call.participants]);
  const host = isHost(call);
  const actions: SheetAction[] = [{ label: 'Пригласить', icon: 'person-add-outline', onPress: () => setAdding(true) }];
  const { guestLink } = useCallRoom();
  if (host && guestLink)
    actions.push({ label: 'Ссылка для гостей', icon: 'link-outline', onPress: () => void Share.share({ message: guestLink }).catch(() => {}) });
  const kick = (t: Tile) =>
    Alert.alert('Удалить гостя?', `${t.name} выйдет из конференции.`, [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: () => void decideGuest(t.key.slice(6), 'deny').catch((e: any) => Alert.alert('Не получилось', e.message)) },
    ]);
  if (host) actions.push({ label: 'Завершить для всех', icon: 'close-circle-outline', danger: true, onPress: endForAll });
  const sorted = [...call.participants].sort((a, b) => Number(b.state === 'joined') - Number(a.state === 'joined'));

  const toggle = (u: UserShort) =>
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(u.id)) n.add(u.id);
      return n;
    });

  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={`Участники · ${call.participants.length + guests.length}`} actions={actions}>
        <ScrollView style={{ maxHeight: 320 }}>
          {sorted.map((p) => (
            <View key={p.id} style={[styles.person, { borderBottomColor: c.border }]}>
              <Avatar size={36} url={p.avatar_thumb_url} thumb={p.avatar_thumb_url} letter={p.name[0]} seed={p.id} />
              <Text style={{ flex: 1, color: c.text, fontSize: 15 }} numberOfLines={1}>
                {p.name}
                {p.role === 'host' ? ' · ведущий' : ''}
              </Text>
              <Text style={{ color: p.state === 'joined' ? c.accent : c.textMuted, fontSize: 13 }}>{STATE[p.state]}</Text>
            </View>
          ))}
          {guests.map((t) => (
            <View key={t.key} style={[styles.person, { borderBottomColor: c.border }]}>
              <Avatar size={36} letter={t.name[0]} seed={t.name.length} />
              <Text style={{ flex: 1, color: c.text, fontSize: 15 }} numberOfLines={1}>
                {t.name}
              </Text>
              <Text style={{ color: c.accent, fontSize: 13 }}>гость</Text>
              {host ? (
                <Press onPress={() => kick(t)} hitSlop={8} accessibilityLabel={`Удалить из конференции: ${t.name}`}>
                  <Ionicons name="person-remove-outline" size={19} color={c.danger} />
                </Press>
              ) : null}
            </View>
          ))}
        </ScrollView>
      </Sheet>
      <Modal visible={adding} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal onRequestClose={() => setAdding(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScreenHeader title="Пригласить в звонок" onBack={() => setAdding(false)} />
          <UserList selected={picked} exclude={inCall} onToggle={toggle} />
          <View style={{ padding: 16 }}>
            <Button
              title={`Пригласить${picked.size ? ` (${picked.size})` : ''}`}
              disabled={!picked.size}
              onPress={() => {
                invite([...picked]);
                setPicked(new Set());
                setAdding(false);
              }}
            />
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  topRow: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center' },
  titleBox: { position: 'absolute', left: 64, right: 64, alignItems: 'center' },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  sub: { color: 'rgba(255,255,255,0.75)', fontSize: 13, fontVariant: ['tabular-nums'], textAlign: 'center' },
  topBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 40, minWidth: 40, paddingHorizontal: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.14)', justifyContent: 'center' },
  topBadge: { color: '#fff', fontWeight: '700', fontSize: 13 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: { borderRadius: 16, overflow: 'hidden', backgroundColor: '#16231d', borderWidth: 2 },
  tileCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tileLabel: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    maxWidth: '85%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  tileName: { color: '#fff', fontSize: 13, fontWeight: '600', flexShrink: 1 },
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  pip: { position: 'absolute', right: 12, top: 8, width: 104, height: 148, borderRadius: 14, overflow: 'hidden', backgroundColor: '#000' },
  controls: { flexDirection: 'row', justifyContent: 'space-evenly', paddingHorizontal: 4 },
  banner: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(229,72,77,0.9)',
  },
  bannerText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
