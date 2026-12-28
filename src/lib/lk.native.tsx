import { isRunningInExpoGo } from 'expo';
import { setAudioModeAsync } from 'expo-audio';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import type { Lk, TrackRef } from './lk';

/**
 * Есть ли звонки в этой сборке: в Expo Go нативных модулей WebRTC и LiveKit нет, и импорт библиотеки там
 * падает. Не через NativeModules.WebRTCModule: само обращение к нему создаёт WebRTC — на старте это лишнее.
 */
export const lkReady = !isRunningInExpoGo();

let core: typeof import('./lkCore') | null = null;
function load() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  core ??= require('./lkCore') as typeof import('./lkCore');
  return core;
}
/** Библиотека звонков; первый вызов её загружает. Только если lkReady. */
export const getLk = (): Lk => load().LK;
/** Загрузить заранее, чтобы первый звонок не ждал. */
export function warmLk() {
  if (!lkReady) return;
  try {
    load();
  } catch (e: any) {
    console.warn('[calls]', e?.message); // звонок покажет ошибку сам
  }
}
export const lkUnavailable = 'Звонки работают в установленной версии приложения, в Expo Go их нет.';

/** Звук собеседников WebRTC на телефоне играет сам. */
export const playRemoteAudio = (_track: unknown, _on: boolean) => {};

/**
 * Режим «разговор»: аппаратное эхоподавление, трубка или динамик. Аудио — к уху (как обычный
 * звонок), видео — на динамик. Android: порядок выбора выхода; iOS: политика сессии LiveKit.
 */
export const audioSession = {
  /** system — звонок ведёт система (syscall): на iOS звуком управляет CallKit целиком, на Android
   *  фокус держит Telecom, LiveKit только выбирает устройство. */
  async start(speaker: boolean, system = false) {
    const { rn } = load();
    if (Platform.OS === 'ios') {
      if (system) return;
      rn.setupIOSAudioManagement(speaker);
    } else
      await rn.AudioSession.configureAudio({
        android: {
          preferredOutputList: speaker ? ['bluetooth', 'headset', 'speaker', 'earpiece'] : ['bluetooth', 'headset', 'earpiece', 'speaker'],
          audioTypeOptions: { ...rn.AndroidAudioTypePresets.communication, manageAudioFocus: !system },
        },
      });
    await rn.AudioSession.startAudioSession();
  },
  stop() {
    core?.rn.AudioSession.stopAudioSession().catch(() => {});
    // как после записи голосового (Composer): обычный режим, голосовые — в динамик
    setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
  },
  // ponytail: на Android «выкл» — всегда трубка, даже при Bluetooth; выбор устройства — если попросят
  setSpeaker(on: boolean) {
    core?.rn.AudioSession.selectAudioOutput(Platform.OS === 'ios' ? (on ? 'force_speaker' : 'default') : on ? 'speaker' : 'earpiece').catch(() => {});
  },
};

export function VideoView({ trackRef, mirror, zOrder, style }: { trackRef: TrackRef; mirror?: boolean; zOrder?: number; style?: ViewStyle }) {
  if (!core) return null; // плитки с видео бывают только в комнате — библиотека уже загружена
  // VideoTrack раскрывает style объектом — массив стилей ему не передать
  return <core.rn.VideoTrack trackRef={trackRef} mirror={mirror} zOrder={zOrder} objectFit="cover" style={StyleSheet.flatten(style)} />;
}
