import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { FlipType, ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '@/components/ui';
import { useStableCallback } from '@/lib/hooks';

export type EditedImage = { uri: string; width: number; height: number };

// пропорции рамки; у вертикального фото 4:3 и 16:9 переворачиваются в 3:4 и 9:16
const PRESETS: [string, number | null][] = [
  ['Свободно', null],
  ['1:1', 1],
  ['4:3', 4 / 3],
  ['16:9', 16 / 9],
];
const MIN = 48; // меньше рамку не сжать — иначе за углы не ухватиться
const HIT = 36; // насколько близко к углу надо коснуться, чтобы тянуть угол, а не двигать рамку
const MARGIN = 24;

const clamp = (v: number, lo: number, hi: number) => {
  'worklet';
  return Math.min(Math.max(v, lo), hi);
};

/**
 * Обрезка, поворот и отражение одного фото. Не Modal, а слой на весь экран — его кладут поверх
 * своего окна (вложенные Modal на iOS не показываются, пока открыта первая).
 * Рамка и превью — в координатах показанной картинки; файл собирается один раз на «Готово»
 * (expo-image-manipulator: поворот → отражение → обрезка), поэтому качество не теряется на шагах.
 */
export function PhotoEditor({ uri, onDone, onCancel }: { uri: string; onDone: (r: EditedImage) => void; onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  // размер берём у самого manipulator, а не у пикера: обрезка считается в его пикселях (EXIF-поворот)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [rot, setRot] = useState(0); // четверти оборота по часовой
  const [flip, setFlip] = useState(false);
  const [preset, setPreset] = useState(0);
  const [rev, setRev] = useState(0); // «сбросить рамку», даже если остальное не поменялось
  const [busy, setBusy] = useState(false);
  const cancel = useStableCallback(onCancel);

  useEffect(() => {
    let live = true;
    const ctx = ImageManipulator.manipulate(uri);
    ctx
      .renderAsync()
      .then((ref) => {
        if (live) setSize({ w: ref.width, h: ref.height });
        ref.release(); // декодированная картинка в памяти нативной стороны — не держим
      })
      .catch((e) => {
        if (!live) return;
        Alert.alert('Не удалось открыть фото', e?.message || '');
        cancel();
      })
      .finally(() => ctx.release());
    return () => {
      live = false;
    };
  }, [uri, cancel]);

  const odd = rot % 2 === 1;
  const dw = size ? (odd ? size.h : size.w) : 1; // размер после поворота, в пикселях файла
  const dh = size ? (odd ? size.w : size.h) : 1;
  const s = size && stage.w ? Math.min((stage.w - MARGIN * 2) / dw, (stage.h - MARGIN * 2) / dh) : 0;
  const bw = dw * s;
  const bh = dh * s;
  const offX = (stage.w - bw) / 2;
  const offY = (stage.h - bh) / 2;
  const ratio = PRESETS[preset][1];
  const aspect = ratio && dw < dh ? 1 / ratio : ratio;

  // рамка обрезки в точках экрана относительно картинки
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const cw = useSharedValue(0);
  const ch = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0, w: 0, h: 0, mode: 4 });
  const pstart = useSharedValue({ x: 0, y: 0, w: 0, h: 0 });

  // новая пропорция, поворот или «сбросить» — рамка заново: наибольшая нужной формы по центру
  useEffect(() => {
    if (!s) return;
    let w = bw;
    let h = bh;
    if (aspect) {
      if (bw / bh > aspect) w = bh * aspect;
      else h = bw / aspect;
    }
    cx.set((bw - w) / 2);
    cy.set((bh - h) / 2);
    cw.set(w);
    ch.set(h);
  }, [s, bw, bh, aspect, rot, rev, cx, cy, cw, ch]);

  // один палец: у угла — тянем угол (противоположный стоит на месте), иначе двигаем рамку
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onBegin((e) => {
      const r = { x: cx.get(), y: cy.get(), w: cw.get(), h: ch.get() };
      const x = e.x - offX;
      const y = e.y - offY;
      let mode = 4; // 0 — левый верх, 1 — правый верх, 2 — левый низ, 3 — правый низ, 4 — сдвиг
      for (let i = 0; i < 4; i++) {
        if (Math.abs(x - (r.x + (i % 2 ? r.w : 0))) < HIT && Math.abs(y - (r.y + (i > 1 ? r.h : 0))) < HIT) mode = i;
      }
      start.set({ ...r, mode });
    })
    .onUpdate((e) => {
      const o = start.get();
      if (o.mode === 4) {
        cx.set(clamp(o.x + e.translationX, 0, bw - o.w));
        cy.set(clamp(o.y + e.translationY, 0, bh - o.h));
        return;
      }
      const right = o.mode % 2 === 1;
      const bottom = o.mode > 1;
      const fx = right ? o.x : o.x + o.w; // неподвижный угол
      const fy = bottom ? o.y : o.y + o.h;
      const px = (right ? o.x + o.w : o.x) + e.translationX;
      const py = (bottom ? o.y + o.h : o.y) + e.translationY;
      let w = clamp(right ? px - fx : fx - px, MIN, right ? bw - fx : fx);
      let h = clamp(bottom ? py - fy : fy - py, MIN, bottom ? bh - fy : fy);
      if (aspect) {
        // ужимаем большую сторону — так рамка не выходит за картинку
        if (w / h > aspect) w = h * aspect;
        else h = w / aspect;
      }
      cx.set(right ? fx : fx - w);
      cy.set(bottom ? fy : fy - h);
      cw.set(w);
      ch.set(h);
    });

  // щипок — масштаб рамки вокруг её центра, форма сохраняется
  const pinch = Gesture.Pinch()
    .onBegin(() => {
      pstart.set({ x: cx.get(), y: cy.get(), w: cw.get(), h: ch.get() });
    })
    .onUpdate((e) => {
      const o = pstart.get();
      const k = clamp(e.scale, MIN / Math.min(o.w, o.h), Math.min(bw / o.w, bh / o.h));
      const w = o.w * k;
      const h = o.h * k;
      cx.set(clamp(o.x + (o.w - w) / 2, 0, bw - w));
      cy.set(clamp(o.y + (o.h - h) / 2, 0, bh - h));
      cw.set(w);
      ch.set(h);
    });

  const box = useAnimatedStyle(() => ({ left: cx.get(), top: cy.get(), width: cw.get(), height: ch.get() }));
  const shadeTop = useAnimatedStyle(() => ({ height: cy.get() }));
  const shadeBottom = useAnimatedStyle(() => ({ top: cy.get() + ch.get() }));
  const shadeLeft = useAnimatedStyle(() => ({ top: cy.get(), height: ch.get(), width: cx.get() }));
  const shadeRight = useAnimatedStyle(() => ({ top: cy.get(), height: ch.get(), left: cx.get() + cw.get() }));

  const rotate = () => {
    // против часовой, как в Telegram. Отражение внешнее (manipulator отражает после поворота),
    // поэтому у отражённого фото тот же визуальный поворот — шаг в другую сторону
    setRot((r) => (flip ? r + 1 : r + 3) % 4);
    setRev((v) => v + 1);
  };
  const mirror = () => {
    cx.set(bw - cx.get() - cw.get()); // рамка остаётся над тем же местом фото
    setFlip((f) => !f);
  };
  const reset = () => {
    setRot(0);
    setFlip(false);
    setPreset(0);
    setRev((v) => v + 1);
  };

  const done = async () => {
    if (!size || !s || busy) return;
    const full = cw.get() >= bw - 1 && ch.get() >= bh - 1;
    if (!rot && !flip && full) return onDone({ uri, width: size.w, height: size.h });
    setBusy(true);
    const ctx = ImageManipulator.manipulate(uri);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      if (rot) ctx.rotate(rot * 90);
      if (flip) ctx.flip(FlipType.Horizontal);
      if (!full) {
        // точки экрана → пиксели файла после поворота
        const x = clamp(Math.round(cx.get() / s), 0, dw - 1);
        const y = clamp(Math.round(cy.get() / s), 0, dh - 1);
        ctx.crop({ originX: x, originY: y, width: Math.min(Math.round(cw.get() / s), dw - x), height: Math.min(Math.round(ch.get() / s), dh - y) });
      }
      const ref = await ctx.renderAsync();
      const r = await ref.saveAsync({ compress: 0.92, format: SaveFormat.JPEG });
      ref.release();
      onDone({ uri: r.uri, width: r.width, height: r.height });
    })().catch((e: any) => {
      Alert.alert('Не удалось сохранить', e?.message || '');
    }).finally(() => {
      ctx.release();
      setBusy(false);
    });
  };

  const tool = (icon: IconName, label: string, onPress: () => void) => (
    <Pressable onPress={onPress} hitSlop={8} style={({ pressed }) => [styles.tool, { opacity: pressed ? 0.6 : 1 }]} accessibilityLabel={label}>
      <Ionicons name={icon} size={24} color="#fff" />
    </Pressable>
  );

  return (
    <View style={[StyleSheet.absoluteFill, styles.root]}>
      <StatusBar style="light" />
      <View style={[styles.bar, { paddingTop: insets.top + 6 }]}>
        <Pressable onPress={onCancel} hitSlop={10} accessibilityRole="button">
          <Text style={styles.barText}>Отмена</Text>
        </Pressable>
        <Pressable onPress={done} hitSlop={10} disabled={!size || busy} accessibilityRole="button">
          {busy ? <ActivityIndicator color="#22c55e" /> : <Text style={[styles.barText, { color: '#22c55e', fontWeight: '700' }]}>Готово</Text>}
        </Pressable>
      </View>

      <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
        <View style={{ flex: 1 }} onLayout={(e) => setStage({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} collapsable={false}>
          {!s || !size ? (
            <ActivityIndicator color="#fff" style={{ flex: 1 }} />
          ) : (
            <View style={{ position: 'absolute', left: offX, top: offY, width: bw, height: bh }}>
              {/* отражение — внешним слоем, поворот — внутренним: тот же порядок, что у manipulator */}
              <View style={[StyleSheet.absoluteFill, { transform: [{ scaleX: flip ? -1 : 1 }] }]}>
                <Image
                  source={{ uri }}
                  contentFit="fill"
                  style={{
                    position: 'absolute',
                    width: size.w * s,
                    height: size.h * s,
                    left: (bw - size.w * s) / 2,
                    top: (bh - size.h * s) / 2,
                    transform: [{ rotate: `${rot * 90}deg` }],
                  }}
                />
              </View>
              <Animated.View style={[styles.shade, { left: 0, right: 0, top: 0 }, shadeTop]} />
              <Animated.View style={[styles.shade, { left: 0, right: 0, bottom: 0 }, shadeBottom]} />
              <Animated.View style={[styles.shade, { left: 0 }, shadeLeft]} />
              <Animated.View style={[styles.shade, { right: 0 }, shadeRight]} />
              <Animated.View style={[styles.box, box]} pointerEvents="none">
                {/* сетка третей и уголки — как в системных редакторах */}
                <View style={[styles.line, { left: '33.33%', top: 0, bottom: 0, width: StyleSheet.hairlineWidth }]} />
                <View style={[styles.line, { left: '66.66%', top: 0, bottom: 0, width: StyleSheet.hairlineWidth }]} />
                <View style={[styles.line, { top: '33.33%', left: 0, right: 0, height: StyleSheet.hairlineWidth }]} />
                <View style={[styles.line, { top: '66.66%', left: 0, right: 0, height: StyleSheet.hairlineWidth }]} />
                <View style={[styles.corner, { left: -3, top: -3, borderLeftWidth: 3, borderTopWidth: 3 }]} />
                <View style={[styles.corner, { right: -3, top: -3, borderRightWidth: 3, borderTopWidth: 3 }]} />
                <View style={[styles.corner, { left: -3, bottom: -3, borderLeftWidth: 3, borderBottomWidth: 3 }]} />
                <View style={[styles.corner, { right: -3, bottom: -3, borderRightWidth: 3, borderBottomWidth: 3 }]} />
              </Animated.View>
            </View>
          )}
        </View>
      </GestureDetector>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 10 }]}>
        <View style={styles.presets}>
          {PRESETS.map(([label], i) => (
            <Pressable
              key={label}
              onPress={() => setPreset(i)}
              style={[styles.preset, preset === i && { backgroundColor: 'rgba(255,255,255,0.18)' }]}
              accessibilityRole="button"
              accessibilityState={{ selected: preset === i }}
            >
              <Text style={{ color: preset === i ? '#fff' : '#bbb', fontWeight: '600' }}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.tools}>
          {tool('refresh-outline', 'Повернуть', rotate)}
          {tool('swap-horizontal-outline', 'Отразить', mirror)}
          {tool('arrow-undo-outline', 'Сбросить', reset)}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#000', zIndex: 10 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 18, paddingBottom: 10 },
  barText: { color: '#fff', fontSize: 17 },
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' },
  box: { position: 'absolute', borderWidth: 1, borderColor: '#fff' },
  line: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.45)' },
  corner: { position: 'absolute', width: 22, height: 22, borderColor: '#fff' },
  bottom: { paddingTop: 10, gap: 14 },
  presets: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  preset: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 14 },
  tools: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 40 },
  tool: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
