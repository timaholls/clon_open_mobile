import { setAudioModeAsync } from 'expo-audio';
// import, а не require: Metro по require отдал бы UMD-сборку, а @livekit/react-native берёт ESM —
// две копии, и его instanceof RemoteVideoTrack не узнал бы наши треки. Без WebRTC импорт безопасен.
import * as LK from 'livekit-client';
import { NativeModules, Platform, StyleSheet, type ViewStyle } from 'react-native';
import type { Lk, TrackRef } from './lk';

// В Expo Go нативных модулей WebRTC и LiveKit нет, а импорт @livekit/react-native там падает
// (NativeEventEmitter без модуля) — подключаем, только если они собраны в приложение.
// registerGlobals ставит WebRTC и полифилы в глобальную область — до первого звонка, поэтому здесь,
// при загрузке модуля.
const built = !!(NativeModules.WebRTCModule && NativeModules.LivekitReactNativeModule);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rn: typeof import('@livekit/react-native') | null = built ? require('@livekit/react-native') : null;
rn?.registerGlobals();
export const lk: Lk | null = rn ? LK : null;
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
    if (!rn) return;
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
    if (!rn) return;
    rn.AudioSession.stopAudioSession().catch(() => {});
    // как после записи голосового (Composer): обычный режим, голосовые — в динамик
    setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
  },
  // ponytail: на Android «выкл» — всегда трубка, даже при Bluetooth; выбор устройства — если попросят
  setSpeaker(on: boolean) {
    rn?.AudioSession.selectAudioOutput(Platform.OS === 'ios' ? (on ? 'force_speaker' : 'default') : on ? 'speaker' : 'earpiece').catch(() => {});
  },
};

export function VideoView({ trackRef, mirror, zOrder, style }: { trackRef: TrackRef; mirror?: boolean; zOrder?: number; style?: ViewStyle }) {
  if (!rn) return null;
  // VideoTrack раскрывает style объектом — массив стилей ему не передать
  return <rn.VideoTrack trackRef={trackRef} mirror={mirror} zOrder={zOrder} objectFit="cover" style={StyleSheet.flatten(style)} />;
}
