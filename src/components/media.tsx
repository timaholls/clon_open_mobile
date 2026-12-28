import { Ionicons } from '@expo/vector-icons';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, FlatList, Keyboard, Linking, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { Easing, FadeOut, runOnJS, useAnimatedStyle, useSharedValue, withTiming, ZoomIn, type SharedValue } from 'react-native-reanimated';
import type { Anchor } from '@/components/FocusMenu';
import { Press } from '@/components/Press';
import { NetImage } from '@/components/NetImage';
import type { IconName } from '@/components/ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { absUrl } from '@/lib/api';
import { fmtDuration } from '@/lib/format';
import { useSettings } from '@/lib/settings';
import type { Attachment } from '@/lib/types';

/**
 * Скачать вложение под исходным именем и открыть системное «Поделиться/Открыть в…».
 * Файлы в S3 публичные, но ключ — UUID; имя задаём сами через путь назначения
 * (тот же грабль, что `<a download>` на сайте, см. Architecture.md бэкенда).
 */
export async function shareAttachment(a: Attachment, messageId: number) {
  const url = absUrl(a.url);
  if (!url) return;
  // в браузере нет файловой системы и «Поделиться» файлом — просто открываем в новой вкладке
  if (Platform.OS === 'web') return Linking.openURL(url);
  // повторный тап, пока качается: второе скачивание в тот же путь упало бы (файл уже есть),
  // и вышла бы ошибка или два окна «Поделиться». Что идёт загрузка — видно по DownloadIndicator
  if (downloads.has(messageId)) return;
  const safe = (a.name || `file_${messageId}`).replace(/[\\/:*?"<>|]/g, '_');
  const dest = new File(Paths.cache, `${messageId}_${safe}`);
  if (!dest.exists) {
    const name = a.name || 'файл';
    setDownload(messageId, { name, progress: null });
    try {
      await File.downloadFileAsync(url, dest, {
        onProgress: ({ bytesWritten, totalBytes }) => {
          // перерисовка — только когда сменился процент
          const p = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 100) / 100 : null;
          if (p !== downloads.get(messageId)?.progress) setDownload(messageId, { name, progress: p });
        },
      });
    } catch (e) {
      // Android пишет прямо в файл: недокачанный остался бы и открывался «битым» со следующего тапа
      try {
        if (dest.exists) dest.delete();
      } catch {}
      throw e;
    } finally {
      setDownload(messageId, null);
    }
  }
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(dest.uri, { dialogTitle: a.name });
  else Alert.alert('Файл сохранён', dest.uri);
}

// Идущие скачивания для «Поделиться» — общие на всё приложение (вызывают из чата и из вложений).
type Download = { name: string; progress: number | null };
const downloads = new Map<number, Download>();
const dlSubs = new Set<() => void>();
let dlLast: Download | null = null;
function setDownload(id: number, d: Download | null) {
  if (d) downloads.set(id, d);
  else downloads.delete(id);
  dlLast = [...downloads.values()].at(-1) ?? null; // снимок для useSyncExternalStore — тот же объект, пока не менялся
  dlSubs.forEach((f) => f());
}
const subscribeDownloads = (f: () => void) => {
  dlSubs.add(f);
  return () => {
    dlSubs.delete(f);
  };
};

/** Плашка «Загружаем файл… 42%» поверх экрана, пока файл качается перед «Поделиться». */
export function DownloadIndicator({ top = 8 }: { top?: number }) {
  const d = useSyncExternalStore(subscribeDownloads, () => dlLast);
  if (!d) return null;
  const more = downloads.size > 1 ? ` (+${downloads.size - 1})` : '';
  return (
    <View pointerEvents="none" style={[styles.download, { top }]} accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color="#fff" />
      <Text style={styles.downloadText} numberOfLines={1}>
        Загружаем «{d.name}»{d.progress != null ? ` ${Math.round(d.progress * 100)}%` : '…'}
        {more}
      </Text>
    </View>
  );
}

/**
 * Фото на весь экран: щипок — увеличить, перетаскивание — двигать, двойное касание — 1× / 2.5×.
 * Без увеличения вертикальный свайп закрывает (dismissY ведёт родитель), горизонтальный не ловим —
 * его забирает листающий список галереи.
 */
function ZoomableImage({
  uri,
  fallback,
  dismissY,
  onDismiss,
  onZoom,
}: {
  uri: string;
  fallback?: string;
  dismissY: SharedValue<number>;
  onDismiss: () => void;
  onZoom: (zoomed: boolean) => void;
}) {
  const { width: W, height: H } = useWindowDimensions();
  const [zoomed, setZoomed] = useState(false);
  const scale = useSharedValue(1);
  const saved = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const sx = useSharedValue(0);
  const sy = useSharedValue(0);

  const report = (z: boolean) => {
    setZoomed(z);
    onZoom(z);
  };

  const reset = () => {
    'worklet';
    scale.set(withTiming(1));
    saved.set(1);
    x.set(withTiming(0));
    y.set(withTiming(0));
    sx.set(0);
    sy.set(0);
    runOnJS(report)(false);
  };

  // сдвиг не дальше краёв увеличенного фото — иначе его можно утащить за экран
  const clamp = (v: number, s: number, size: number) => {
    'worklet';
    const m = ((s - 1) * size) / 2;
    return Math.min(m, Math.max(-m, v));
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.set(Math.min(5, Math.max(1, saved.get() * e.scale)));
      x.set(clamp(x.get(), scale.get(), W));
      y.set(clamp(y.get(), scale.get(), H));
    })
    .onEnd(() => {
      if (scale.get() <= 1.02) reset();
      else {
        saved.set(scale.get());
        runOnJS(report)(true);
      }
    });
  // увеличено — двигаем фото
  const pan = Gesture.Pan()
    .enabled(zoomed)
    .averageTouches(true)
    .onStart(() => {
      sx.set(x.get());
      sy.set(y.get());
    })
    .onUpdate((e) => {
      x.set(clamp(sx.get() + e.translationX, scale.get(), W));
      y.set(clamp(sy.get() + e.translationY, scale.get(), H));
    });
  // не увеличено — свайп вверх/вниз закрывает; уходит в сторону — отдаём листанию
  const dismiss = Gesture.Pan()
    .enabled(!zoomed)
    .activeOffsetY([-12, 12])
    .failOffsetX([-12, 12])
    .onUpdate((e) => {
      dismissY.set(e.translationY);
    })
    .onEnd((e) => {
      if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 900) runOnJS(onDismiss)();
      else dismissY.set(withTiming(0, { duration: 180 }));
    });
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (saved.get() > 1) reset();
      else {
        scale.set(withTiming(2.5));
        saved.set(2.5);
        runOnJS(report)(true);
      }
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() + dismissY.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, dismiss, doubleTap)}>
      {/* жесты ловит неподвижная область на весь экран, а не сдвинутое фото — без «мёртвых» зон */}
      <View style={{ width: W, height: H }} collapsable={false}>
        <Animated.View style={[{ flex: 1 }, style]}>
          {/* миниатюра из ленты (уже в кэше) — сразу, пока оригинал в несколько МБ качается: иначе чёрный экран */}
          <NetImage
            uris={[uri, fallback]}
            placeholder={fallback ? { uri: fallback } : undefined}
            placeholderContentFit="contain"
            style={{ flex: 1 }}
            contentFit="contain"
            transition={120}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const GALLERY_OUT = 210;
export type GalleryItem = { id: number; uri: string; thumb?: string | null };
export type GalleryAction = { label: string; icon: IconName; onPress: (item: GalleryItem) => void; danger?: boolean };

/**
 * Фото на весь экран, как в Telegram: листать влево-вправо по фото чата, свайп вниз/вверх —
 * закрыть (фон светлеет вслед за пальцем), «⋯» — действия с этим фото.
 */
export function Gallery({
  items,
  index,
  onClose,
  actions = [],
  origin,
}: {
  items: GalleryItem[];
  index: number | null;
  onClose: () => void;
  actions?: GalleryAction[];
  /** где на экране миниатюра, по которой нажали: фото вырастает из неё и в неё же возвращается */
  origin?: Anchor | null;
}) {
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const open = index !== null && !!items[index];
  // последний показ держим, пока Modal затухает (на iOS она рисуется до onDismiss)
  // сравниваем по содержимому: вызывающие собирают массив заново на каждом рендере
  const sig = open ? `${index}:${items.map((g) => g.id + g.uri).join('|')}` : '';
  const [shown, setShown] = useState<{ items: GalleryItem[]; index: number; sig: string } | null>(null);
  if (open && shown?.sig !== sig) setShown({ items, index: index!, sig });
  const [cur, setCur] = useState(index ?? 0);
  const [zoomed, setZoomed] = useState(false);
  const [menu, setMenu] = useState(false);
  const dismissY = useSharedValue(0);

  useEffect(() => {
    if (!open) return;
    Keyboard.dismiss(); // поле ввода чата иначе осталось бы поверх
    dismissY.set(0);
    setCur(index!);
    // закрыли увеличенным — фото размонтировались, не сообщив «не увеличено», и листание осталось бы выключенным
    setZoomed(false);
    setMenu(false); // меню прошлого показа не открывается вместе с новым фото
  }, [open, index, dismissY]);

  // Появление и уход: 0 — фото на месте миниатюры, 1 — на весь экран. Окно убирает таймер, а не
  // колбэк анимации: потерянный колбэк оставил бы невидимое окно поверх чата.
  const enter = useSharedValue(0);
  const [mounted, setMounted] = useState(open);
  const [from, setFrom] = useState<Anchor | null>(null);
  if (open && !mounted) setMounted(true);
  if (open && origin && from !== origin) setFrom(origin);
  useEffect(() => {
    if (open) {
      enter.set(withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }));
      return;
    }
    enter.set(withTiming(0, { duration: GALLERY_OUT, easing: Easing.out(Easing.quad) }));
    dismissY.set(withTiming(0, { duration: GALLERY_OUT }));
    const t = setTimeout(() => {
      setMounted(false);
      setFrom(null);
    }, GALLERY_OUT);
    return () => clearTimeout(t);
  }, [open, enter, dismissY]);
  // пролистали к другому фото — его миниатюра в другом месте: просто гаснет, чуть уменьшаясь
  const home = from && shown && cur === shown.index ? from : null;
  // ширина, которую фото занимает на экране целиком (contain), — от неё масштаб до миниатюры
  const full = home ? Math.min(W, (H * home.width) / home.height) : W;
  const k = home ? home.width / full : 0.9;
  const dx = home ? home.x + home.width / 2 - W / 2 : 0;
  const dy = home ? home.y + home.height / 2 - H / 2 : 0;
  const flat = !!home;
  const zoom = useAnimatedStyle(() => {
    const t = enter.get();
    return {
      // из миниатюры — сразу видимым: иначе на её месте моргнула бы пустота
      opacity: flat ? Math.min(1, t * 6) : t,
      transform: [{ translateX: dx * (1 - t) }, { translateY: dy * (1 - t) }, { scale: k + (1 - k) * t }],
    };
  });
  const bg = useAnimatedStyle(() => ({ opacity: enter.get() * (1 - Math.min(Math.abs(dismissY.get()) / 500, 0.7)) }));
  const chrome = useAnimatedStyle(() => ({ opacity: enter.get() * (1 - Math.min(Math.abs(dismissY.get()) / 120, 1)) }));
  const list = shown?.items ?? [];
  const item = list[cur];

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {open ? <StatusBar style="light" /> : null}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, bg]} />
      {/* Modal на Android — отдельное окно: жестам нужен свой корень */}
      <GestureHandlerRootView style={{ flex: 1 }} pointerEvents={open ? 'auto' : 'none'}>
        <Animated.View style={[{ flex: 1 }, zoom]}>
        {shown ? (
          <FlatList
            data={list}
            horizontal
            pagingEnabled
            scrollEnabled={!zoomed}
            initialScrollIndex={shown.index}
            getItemLayout={(_, i) => ({ length: W, offset: W * i, index: i })}
            keyExtractor={(g) => String(g.id)}
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => setCur(Math.round(e.nativeEvent.contentOffset.x / W))}
            windowSize={3}
            renderItem={({ item: g }) => (
              <ZoomableImage uri={g.uri} fallback={g.thumb ?? undefined} dismissY={dismissY} onDismiss={onClose} onZoom={setZoomed} />
            )}
          />
        ) : null}
        </Animated.View>
      </GestureHandlerRootView>
      <Animated.View style={[styles.viewerBar, { top: insets.top + 8 }, chrome]}>
        <Press onPress={onClose} style={styles.viewerBtn} accessibilityLabel="Закрыть">
          <Ionicons name="close" size={24} color="#fff" />
        </Press>
        {list.length > 1 ? (
          <Text style={styles.counter}>
            {cur + 1} из {list.length}
          </Text>
        ) : null}
        {actions.length ? (
          <Press
            onPress={() => setMenu(true)}
            style={styles.viewerBtn}
            accessibilityLabel="Действия"
          >
            <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
          </Press>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </Animated.View>
      {/* «⋯» — тёмное меню прямо под кнопкой, как в «Фото» iOS (шторка поверх окна галереи
          открывалась бы под ним) */}
      {menu ? (
        <>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(false)} accessibilityLabel="Закрыть меню" />
          <Animated.View
            entering={ZoomIn.springify().damping(16).stiffness(320)}
            exiting={FadeOut.duration(120)}
            style={[styles.viewerMenu, { top: insets.top + 60 }]}
          >
            {actions.map((a, i) => (
              <Press
                key={a.label}
                onPress={() => {
                  setMenu(false);
                  // действие — когда меню закрылось: системное «Поделиться» не перекрывается им
                  if (item) setTimeout(() => a.onPress(item), 150);
                }}
                accessibilityRole="button"
                style={[styles.viewerMenuItem, i > 0 && styles.viewerMenuSep]}
              >
                <Text style={{ color: a.danger ? '#f87171' : '#fff', fontSize: 16.5, flex: 1 }}>{a.label}</Text>
                <Ionicons name={a.icon} size={20} color={a.danger ? '#f87171' : '#fff'} />
              </Press>
            ))}
          </Animated.View>
        </>
      ) : null}
      {/* «Сохранить или поделиться» из галереи: окно галереи закрыло бы плашку экрана под ним */}
      <DownloadIndicator top={insets.top + 64} />
    </Modal>
  );
}

/** Одно фото без листания и действий (кроме «Поделиться») — для мест вне переписки. */
export function ImageViewer({ uri, onClose, onShare }: { uri: string | null; onClose: () => void; onShare?: () => void }) {
  const items = uri ? [{ id: 0, uri }] : [];
  return (
    <Gallery
      items={items}
      index={uri ? 0 : null}
      onClose={onClose}
      actions={onShare ? [{ label: 'Сохранить или поделиться', icon: 'share-outline', onPress: onShare }] : []}
    />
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
      <StatusBar style="light" />
      {/* на Android Modal рисуется под панелью навигации — родные кнопки плеера уходили под неё */}
      <VideoView
        player={player}
        style={{ flex: 1, marginBottom: Platform.OS === 'android' ? insets.bottom : 0 }}
        contentFit="contain"
        nativeControls
        fullscreenOptions={{ enable: true }}
      />
      <Press
        onPress={onClose}
        style={[styles.viewerBtn, { position: 'absolute', top: insets.top + 8, left: 12 }]}
        accessibilityLabel="Закрыть"
      >
        <Ionicons name="close" size={24} color="#fff" />
      </Press>
    </View>
  );
}

/** Голосовое: кнопка, полоса прогресса, время. Плеер создаётся только при первом нажатии. */
// Волна голосового: настоящих уровней сервер не хранит — рисуем устойчивый узор по адресу
// (у одного сообщения всегда одинаковый), закрашенный по ходу проигрывания.
const BARS = 28;
function waveOf(url: string) {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
  return Array.from({ length: BARS }, (_, i) => {
    h = (h * 1103515245 + 12345) | 0;
    const r = ((h >>> 16) & 0xff) / 255;
    return 0.25 + 0.75 * Math.abs(Math.sin(i / 3 + r * 2)) * (0.5 + r / 2);
  });
}

function Wave({ url, progress, color, muted }: { url: string; progress: number; color: string; muted: string }) {
  const bars = useMemo(() => waveOf(url), [url]);
  return (
    <View style={styles.wave}>
      {bars.map((b, i) => (
        <View key={i} style={{ width: 3, borderRadius: 2, height: 4 + b * 20, backgroundColor: i / BARS < progress ? color : muted, opacity: i / BARS < progress ? 1 : 0.5 }} />
      ))}
    </View>
  );
}

const RATES = [1, 1.5, 2];

/** Голосовое: кнопка, волна, время, скорость. Плеер создаётся только при первом нажатии. */
export function AudioBubble({ url, color, muted }: { url: string; color: string; muted: string }) {
  const [active, setActive] = useState(false);
  if (!active) {
    return (
      <Press onPress={() => setActive(true)} style={styles.audio} accessibilityLabel="Воспроизвести">
        <View style={[styles.play, { backgroundColor: color }]}>
          <Ionicons name="play" size={18} color="#fff" />
        </View>
        <Wave url={url} progress={0} color={color} muted={muted} />
        <Text style={{ color: muted, fontSize: 12, width: 36 }}>0:00</Text>
      </Press>
    );
  }
  return <ActiveAudio url={url} color={color} muted={muted} />;
}

// iOS по умолчанию играет в категории, которая слушается беззвучного режима: голосовые шли
// молча, пока запись (Composer) не переключала сессию. Один раз при загрузке — записи ещё нет,
// а позже вызов без allowsRecording остановил бы идущую запись.
if (Platform.OS === 'ios') setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});

/** Играющее голосовое — одно на приложение: новое ставит прежнее на паузу, как в Telegram. */
let playing: AudioPlayer | null = null;

function ActiveAudio({ url, color, muted }: { url: string; color: string; muted: string }) {
  const player = useAudioPlayer(url);
  const st = useAudioPlayerStatus(player);
  const { voiceRate, update } = useSettings();
  const play = () => {
    if (playing && playing !== player) {
      try {
        playing.pause();
      } catch {} // плеер уже освобождён
    }
    playing = player;
    player.play();
  };
  const playLoaded = useEffectEvent(() => play());
  useEffect(() => {
    if (st.isLoaded) playLoaded(); // первое нажатие уже было — играем сразу после загрузки
  }, [st.isLoaded]);
  useEffect(
    () => () => {
      if (playing === player) playing = null; // пузырь ушёл из ленты — плеер освобождается вместе с ним
    },
    [player],
  );
  useEffect(() => {
    player.setPlaybackRate(voiceRate); // скорость общая для всех голосовых, как в Telegram
  }, [player, voiceRate]);
  const progress = st.duration ? st.currentTime / st.duration : 0;
  const toggle = () => {
    if (st.playing) player.pause();
    else {
      if (st.didJustFinish || (st.duration && st.currentTime >= st.duration - 0.1)) player.seekTo(0);
      play();
    }
  };
  const nextRate = () => update({ voiceRate: RATES[(RATES.indexOf(voiceRate) + 1) % RATES.length] });
  return (
    <View style={styles.audio}>
      <Press onPress={toggle} style={[styles.play, { backgroundColor: color }]} accessibilityLabel={st.playing ? 'Пауза' : 'Воспроизвести'}>
        {!st.isLoaded ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name={st.playing ? 'pause' : 'play'} size={18} color="#fff" />}
      </Press>
      <Press onPress={toggle} style={{ flex: 1 }}>
        <Wave url={url} progress={progress} color={color} muted={muted} />
      </Press>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={{ color: muted, fontSize: 12 }}>{fmtDuration(st.playing ? st.currentTime : st.duration || 0)}</Text>
        <Press onPress={nextRate} hitSlop={8} style={[styles.rate, { borderColor: muted }]} accessibilityLabel="Скорость воспроизведения">
          <Text style={{ color: muted, fontSize: 11, fontWeight: '700' }}>{String(voiceRate).replace('.', ',')}×</Text>
        </Press>
      </View>
    </View>
  );
}


const styles = StyleSheet.create({
  viewerBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  counter: { color: '#fff', fontSize: 16, fontWeight: '600' },
  viewerMenu: {
    position: 'absolute',
    right: 12,
    minWidth: 250,
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: 'rgba(38, 38, 40, 0.97)',
    transformOrigin: 'top right',
  },
  viewerMenuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 48 },
  viewerMenuSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.15)' },
  viewerBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  audio: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 220, paddingVertical: 2 },
  play: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  wave: { flex: 1, height: 28, flexDirection: 'row', alignItems: 'center', gap: 2, overflow: 'hidden' },
  rate: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  download: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '90%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  downloadText: { color: '#fff', fontSize: 13, flexShrink: 1 },
});
