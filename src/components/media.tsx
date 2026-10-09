import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { absUrl } from '@/lib/api';
import { fmtDuration } from '@/lib/format';
import type { Attachment } from '@/lib/types';

/**
 * Скачать вложение под исходным именем и открыть системное «Поделиться/Открыть в…».
 * Файлы в S3 публичные, но ключ — UUID; имя задаём сами через путь назначения
 * (тот же грабль, что `<a download>` на сайте, см. Architecture.md бэкенда).
 */
export async function shareAttachment(a: Attachment, messageId: number) {
  const url = absUrl(a.url);
  if (!url) return;
  const safe = (a.name || `file_${messageId}`).replace(/[\\/:*?"<>|]/g, '_');
  const dest = new File(Paths.cache, `${messageId}_${safe}`);
  if (!dest.exists) await File.downloadFileAsync(url, dest);
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(dest.uri, { dialogTitle: a.name });
  else Alert.alert('Файл сохранён', dest.uri);
}

export function ImageViewer({ uri, onClose, onShare }: { uri: string | null; onClose: () => void; onShare?: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!uri} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {uri ? <Image source={{ uri }} style={{ flex: 1 }} contentFit="contain" /> : null}
        <View style={[styles.viewerBar, { top: insets.top + 8 }]}>
          <Pressable onPress={onClose} style={styles.viewerBtn} accessibilityLabel="Закрыть">
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
          {onShare ? (
            <Pressable onPress={onShare} style={styles.viewerBtn} accessibilityLabel="Поделиться">
              <Ionicons name="share-outline" size={22} color="#fff" />
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

export function VideoModal({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  return (
    <Modal visible={!!uri} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {uri ? <VideoBody uri={uri} onClose={onClose} /> : null}
    </Modal>
  );
}

function VideoBody({ uri, onClose }: { uri: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(uri, (p) => p.play());
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls fullscreenOptions={{ enable: true }} />
      <Pressable onPress={onClose} style={[styles.viewerBtn, { position: 'absolute', top: insets.top + 8, left: 12 }]} accessibilityLabel="Закрыть">
        <Ionicons name="close" size={24} color="#fff" />
      </Pressable>
    </View>
  );
}

/** Голосовое: кнопка, полоса прогресса, время. Плеер создаётся только при первом нажатии. */
export function AudioBubble({ url, color, muted }: { url: string; color: string; muted: string }) {
  const [active, setActive] = useState(false);
  if (!active) {
    return (
      <Pressable onPress={() => setActive(true)} style={styles.audio} accessibilityLabel="Воспроизвести">
        <View style={[styles.play, { backgroundColor: color }]}>
          <Ionicons name="play" size={18} color="#fff" />
        </View>
        <View style={[styles.track, { backgroundColor: muted }]} />
        <Text style={{ color: muted, fontSize: 12, width: 36 }}>0:00</Text>
      </Pressable>
    );
  }
  return <ActiveAudio url={url} color={color} muted={muted} />;
}

function ActiveAudio({ url, color, muted }: { url: string; color: string; muted: string }) {
  const player = useAudioPlayer(url);
  const st = useAudioPlayerStatus(player);
  useEffect(() => {
    if (st.isLoaded) player.play(); // первое нажатие уже было — играем сразу после загрузки
  }, [st.isLoaded]);
  const progress = st.duration ? st.currentTime / st.duration : 0;
  const toggle = () => {
    if (st.playing) player.pause();
    else {
      if (st.didJustFinish || (st.duration && st.currentTime >= st.duration - 0.1)) player.seekTo(0);
      player.play();
    }
  };
  return (
    <Pressable onPress={toggle} style={styles.audio} accessibilityLabel={st.playing ? 'Пауза' : 'Воспроизвести'}>
      <View style={[styles.play, { backgroundColor: color }]}>
        {!st.isLoaded ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name={st.playing ? 'pause' : 'play'} size={18} color="#fff" />}
      </View>
      <View style={[styles.track, { backgroundColor: muted }]}>
        <View style={{ width: `${Math.min(100, progress * 100)}%`, height: '100%', backgroundColor: color, borderRadius: 2 }} />
      </View>
      <Text style={{ color: muted, fontSize: 12, width: 36 }}>{fmtDuration(st.playing ? st.currentTime : st.duration || 0)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  viewerBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between' },
  viewerBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  audio: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 220, paddingVertical: 2 },
  play: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden', opacity: 0.6 },
});
