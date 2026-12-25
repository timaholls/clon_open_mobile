import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { Avatar, type IconName } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { acceptCall, callFace, callsAvailable, declineCall, startCallService, stopCallService, useCall, type CallState } from '@/lib/calls';
import { useLowMotion } from '@/lib/motion';
import { fmtDuration } from '@/lib/format';

// Экран звонка — в одной гамме в обеих темах, как у Telegram: зелёный градиент и белый текст.
const GRADIENT = ['#1f6f4a', '#0f3d2a', '#0b1410'] as const;
export const CALL_BG = GRADIENT[2];
export const CALL_RED = '#e5484d';
const GREEN = '#15803d';
// тот же файл — звук канала пушей chatcom_calls (app.json → expo-notifications → sounds)
const RINGTONE = require('../../assets/sounds/ringtone.wav');

/**
 * Звонки на всё приложение: слушает события звонков, пока есть сессия, показывает входящий поверх
 * любого экрана и плашку «вернуться к звонку», когда экран звонка свёрнут.
 */
export function CallHost() {
  const { user, ready, sessionServer } = useAuth();
  const uid = user?.id;
  const call = useCall();
  const path = usePathname();

  useEffect(() => {
    // где звонок не принять (Expo Go) — не слушаем: экран входящего там бесполезен
    if (!uid || !ready || !callsAvailable()) return;
    startCallService(uid);
    return stopCallService;
  }, [uid, ready, sessionServer]);

  // системный экран звонит сам (рингтон канала / CallKit) — второй звонок поверх не нужен
  useRingtone(call.phase === 'incoming' && !call.system);

  if (call.phase === 'incoming' && call.call) return <Incoming call={call} />;
  if ((call.phase === 'outgoing' || call.phase === 'connecting' || call.phase === 'connected') && path !== '/call') {
    return <ReturnPill call={call} />;
  }
  return null;
}

/** Рингтон и вибрация, пока звонят. Беззвучный режим телефона — только вибрация. */
function useRingtone(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let alive = true;
    let player: AudioPlayer | null = null;
    setAudioModeAsync({ playsInSilentMode: false })
      .catch(() => {})
      .then(() => {
        if (!alive) return;
        try {
          player = createAudioPlayer(RINGTONE);
          player.loop = true;
          player.play(); // браузер без жеста пользователя может не дать — останется вибрация/экран
        } catch {}
      });
    if (Platform.OS !== 'web') Vibration.vibrate([0, 1000, 1500], true);
    return () => {
      alive = false;
      Vibration.cancel();
      player?.remove();
      // как у голосовых (media.tsx): воспроизведение и в беззвучном
      setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    };
  }, [on]);
}

function Incoming({ call }: { call: CallState }) {
  const c = call.call!;
  const status =
    c.kind === 'conference'
      ? 'Приглашение в конференцию'
      : c.kind === 'group'
        ? `${c.created_by.name} · групповой ${c.video ? 'видеозвонок' : 'звонок'}`
        : c.video
          ? 'Входящий видеозвонок'
          : 'Входящий аудиозвонок';
  const content = (
    <CallStage face={callFace(call)} status={status} ringing>
      <RoundButton icon="call" rotate label="Отклонить" bg={CALL_RED} onPress={declineCall} />
      <RoundButton icon={c.video ? 'videocam' : 'call'} label="Принять" bg={GREEN} onPress={acceptCall} />
    </CallStage>
  );
  // поверх открытых <Modal> и модальных экранов — как блокировка (AppLock): iOS — слой в окне,
  // Android — свой Dialog; «Назад» звонок не сбрасывает
  return Platform.OS === 'ios' ? (
    <FullWindowOverlay>{content}</FullWindowOverlay>
  ) : (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
      {content}
    </Modal>
  );
}

function ReturnPill({ call }: { call: CallState }) {
  const insets = useSafeAreaInsets();
  const clock = useCallClock(call.startedAt);
  return (
    <View pointerEvents="box-none" style={[styles.pillWrap, { top: insets.top + 6 }]}>
      <Pressable
        onPress={() => router.navigate('/call')}
        accessibilityRole="button"
        accessibilityLabel="Вернуться к звонку"
        style={({ pressed }) => [styles.pill, { opacity: pressed ? 0.8 : 1 }]}
      >
        <Ionicons name={call.camera ? 'videocam' : 'call'} size={14} color="#fff" />
        <Text style={styles.pillText} numberOfLines={1}>
          {callFace(call).name} · {callStatus(call, clock)}
        </Text>
      </Pressable>
    </View>
  );
}

/** Строка под именем: «Вызов…», таймер разговора или итог. */
export function callStatus(s: CallState, clock: string) {
  if (s.reason) return s.reason;
  if (s.phase === 'outgoing') return !s.call || s.call.kind === 'direct' ? 'Вызов…' : 'Ждём участников…';
  if (s.phase === 'connecting') return 'Подключение…';
  return clock;
}

/** Длительность разговора «м:сс», обновляется раз в секунду. */
export function useCallClock(startedAt: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return startedAt ? fmtDuration(Math.max(0, now - startedAt) / 1000) : '';
}

export type Face = ReturnType<typeof callFace>;

/** Аватар собеседника или значок группы/конференции. */
export function FaceAvatar({ face, size }: { face: Face; size: number }) {
  return face.group ? (
    <Avatar size={size} icon="people" />
  ) : (
    <Avatar size={size} url={face.avatar} thumb={face.avatar} letter={face.name[0]} seed={face.id} />
  );
}

/** Общий вид входящего и аудиозвонка: градиент, аватар, имя, статус, кнопки внизу. */
export function CallStage({
  face,
  status,
  ringing,
  top,
  children,
}: {
  face: Face;
  status: string;
  ringing?: boolean;
  /** строка сверху: свернуть, участники */
  top?: ReactNode;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <LinearGradient colors={GRADIENT} style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 28 }]}>
      <View style={styles.top}>{top}</View>
      <View style={styles.head}>
        <Pulse active={!!ringing} size={128}>
          <FaceAvatar face={face} size={128} />
        </Pulse>
        <Text style={styles.name} numberOfLines={2}>
          {face.name}
        </Text>
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {status}
        </Text>
      </View>
      <View style={styles.buttons}>{children}</View>
    </LinearGradient>
  );
}

/** Расходящееся кольцо вокруг аватара, пока звонок не принят. */
function Pulse({ active, size, children }: { active: boolean; size: number; children: ReactNode }) {
  const reduce = useLowMotion();
  const p = useSharedValue(0);
  const on = active && !reduce;
  useEffect(() => {
    if (!on) return;
    p.set(withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1));
    return () => cancelAnimation(p);
  }, [on, p]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.3 * (1 - p.get()), transform: [{ scale: 1 + 0.45 * p.get() }] }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {on ? <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: '#fff' }, ring]} /> : null}
      {children}
    </View>
  );
}

export function RoundButton({
  icon,
  label,
  onPress,
  bg,
  active,
  rotate,
  size = 68,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** своя заливка (принять/сбросить); без неё — полупрозрачная, белая когда active */
  bg?: string;
  active?: boolean;
  /** трубка «положена» — как кнопка сброса у Telegram */
  rotate?: boolean;
  size?: number;
}) {
  return (
    <View style={styles.btnCol}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={active === undefined ? undefined : { selected: active }}
        hitSlop={6}
        style={({ pressed }) => ({
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: bg ?? (active ? '#fff' : 'rgba(255,255,255,0.16)'),
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <Ionicons
          name={icon}
          size={Math.round(size * 0.44)}
          color={!bg && active ? CALL_BG : '#fff'}
          style={rotate ? { transform: [{ rotate: '135deg' }] } : undefined}
        />
      </Pressable>
      <Text style={styles.btnLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center' },
  head: { flex: 1, alignItems: 'center', paddingHorizontal: 24, paddingTop: 24 },
  name: { color: '#fff', fontSize: 28, fontWeight: '700', marginTop: 24, textAlign: 'center' },
  status: { color: 'rgba(255,255,255,0.75)', fontSize: 16, marginTop: 8, fontVariant: ['tabular-nums'], textAlign: 'center' },
  buttons: { flexDirection: 'row', justifyContent: 'space-evenly', paddingHorizontal: 8 },
  btnCol: { alignItems: 'center', flex: 1, maxWidth: 96 },
  btnLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 8 },
  pillWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 10 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '86%',
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: GREEN,
  },
  pillText: { color: '#fff', fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 1 },
});
