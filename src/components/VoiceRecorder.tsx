import { AudioModule, RecordingPresets, setAudioModeAsync, type AudioRecorder, type RecordingOptions } from 'expo-audio';
import { useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { fmtDuration } from '@/lib/format';
import { useStableCallback } from '@/lib/hooks';
import { useColors } from '@/lib/theme';

const MAX_RECORD_SEC = 300;
const BARS = 24;

/** Идущая запись. stop — остановить и забрать файл (null — не записалось); второй вызов ничего не делает. */
export type Voice = { recorder: AudioRecorder; stop: () => Promise<{ uri: string; sec: number } | null> };

/**
 * Включить микрофон. Рекордер создаём здесь, по нажатию, а не хуком useAudioRecorder в поле ввода:
 * тот заводил нативный рекордер при каждом открытии чата, а useAudioRecorderState опрашивал его
 * 8 раз в секунду всё время, пока чат открыт, — и без всякой записи.
 */
export async function startVoice(): Promise<Voice | null> {
  let recorder: AudioRecorder | null = null;
  const quiet = () => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
  try {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Нет доступа к микрофону', 'Разрешите запись звука в настройках телефона.');
      return null;
    }
    // сначала режим, потом рекордер: iOS запоминает разрешение записи при его создании
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    const { ios, android, web, ...common } = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };
    // конструктор ждёт плоские настройки своей платформы (так их готовит и сам useAudioRecorder)
    // eslint-disable-next-line import/namespace -- класс нативного модуля, правило его не видит (типы — видят)
    recorder = new AudioModule.AudioRecorder({ ...common, ...Platform.select<object>({ ios, android, default: web }) } as Partial<RecordingOptions>);
    await recorder.prepareToRecordAsync();
    recorder.record();
  } catch {
    recorder?.release();
    await quiet();
    return null;
  }
  const r = recorder;
  let done = false;
  return {
    recorder: r,
    stop: async () => {
      if (done) return null;
      done = true;
      const sec = r.getStatus().durationMillis / 1000;
      await r.stop().catch(() => {});
      const uri = r.uri;
      r.release();
      await quiet();
      return uri ? { uri, sec } : null;
    },
  };
}

/** Строка идущей записи: время и живая волна громкости — видно, что микрофон слышит. */
export function VoiceRecorder({ voice, holding, onLimit }: { voice: Voice; holding: boolean; onLimit: () => void }) {
  const c = useColors();
  const [sec, setSec] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const limit = useStableCallback(onLimit);
  useEffect(() => {
    let over = false;
    const t = setInterval(() => {
      if (over) return;
      const s = voice.recorder.getStatus();
      setSec(Math.floor(s.durationMillis / 1000));
      // metering — дБ, примерно −60…0
      setLevels((p) => [...p.slice(1 - BARS), Math.max(0, Math.min(1, ((s.metering ?? -60) + 60) / 60))]);
      if (s.durationMillis / 1000 >= MAX_RECORD_SEC) {
        over = true;
        limit();
      }
    }, 100);
    return () => {
      clearInterval(t);
      voice.stop(); // ушли из чата посреди записи — микрофон не остаётся включённым
    };
  }, [voice, limit]);

  const p = useSharedValue(1);
  useEffect(() => {
    p.set(withRepeat(withSequence(withTiming(0.25, { duration: 600 }), withTiming(1, { duration: 600 })), -1));
  }, [p]);
  const blink = useAnimatedStyle(() => ({ opacity: p.get() }));

  return (
    <Animated.View entering={FadeIn.duration(150)} style={[styles.box, { backgroundColor: c.surface2 }]}>
      <Animated.View style={[styles.dot, { backgroundColor: c.danger }, blink]} />
      <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{fmtDuration(sec)}</Text>
      <View style={styles.wave}>
        {levels.map((l, i) => (
          <View key={i} style={[styles.bar, { height: 4 + l * 22, backgroundColor: c.accent }]} />
        ))}
      </View>
      {holding ? <Text style={{ color: c.textMuted, fontSize: 12 }}>отпустите — отправить</Text> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, height: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  wave: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2, marginHorizontal: 10, height: 28, overflow: 'hidden' },
  bar: { width: 3, borderRadius: 2 },
});
