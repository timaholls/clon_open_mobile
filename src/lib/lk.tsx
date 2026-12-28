import * as LK from 'livekit-client';
import { useEffect, useRef } from 'react';
import { View, type ViewStyle } from 'react-native';

// LiveKit в браузере: livekit-client работает на стандартном WebRTC как есть.
// На телефоне Metro берёт lk.native.tsx — интерфейс тот же.

export type Lk = typeof LK;
/** Что показывать в плитке: участник + его опубликованное видео (TrackReference у LiveKit). */
export type TrackRef = { participant: LK.Participant; publication: LK.TrackPublication; source: LK.Track.Source };

export const lkReady = typeof RTCPeerConnection !== 'undefined' && LK.isBrowserSupported();
export const getLk = (): Lk => LK;
export const warmLk = () => {}; // в браузере библиотека уже загружена
export const lkUnavailable = 'Этот браузер не поддерживает звонки.';

// звук собеседников браузеру нужен в <audio>; телефон играет его сам
const audios = new Set<HTMLMediaElement>();
export function playRemoteAudio(track: LK.Track, on: boolean) {
  if (track.kind !== LK.Track.Kind.Audio) return;
  if (!on) {
    track.detach().forEach((el) => {
      el.remove();
      audios.delete(el);
    });
    return;
  }
  const el = track.attach();
  document.body.appendChild(el);
  audios.add(el);
}

/** Аудиосессия: в браузере выход звука выбирает система — только убираем <audio> после звонка. */
export const audioSession = {
  start: async (_speaker: boolean, _system?: boolean) => {},
  stop: () => {
    audios.forEach((el) => el.remove());
    audios.clear();
  },
  setSpeaker: (_on: boolean) => {},
};

export function VideoView({ trackRef, mirror, style }: { trackRef: TrackRef; mirror?: boolean; zOrder?: number; style?: ViewStyle }) {
  const ref = useRef<HTMLVideoElement>(null);
  const track = trackRef.publication.track;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return (
    <View style={[{ overflow: 'hidden' }, style]}>
      {/* звук идёт отдельными <audio> — у видео его нет */}
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        style={{ width: '100%', height: '100%', objectFit: 'cover', transform: mirror ? 'scaleX(-1)' : undefined }}
      />
    </View>
  );
}
