import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { createContext, useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '@/components/ui';
import { tap } from '@/lib/hooks';
import { useColors, useIsDark } from '@/lib/theme';

/** Место для элемента по центру (предпросмотр чата): высота, которую оставляет меню, и ширина
 *  карточки — по ней же выравнивается меню, иначе на планшете оно отрывалось к краю окна. */
export const FocusRoom = createContext({ height: 10_000, width: 480 });

/** Где на экране был элемент, на котором зажали палец (measureInWindow). */
export type Anchor = { x: number; y: number; width: number; height: number };

type Props = {
  visible: boolean;
  onClose: () => void;
  /** нет — элемент по центру (предпросмотр чата) */
  anchor?: Anchor | null;
  focused: ReactNode;
  above?: ReactNode;
  menu: ReactNode;
  align?: 'left' | 'right';
};

/**
 * Меню по долгому нажатию, как в Telegram: всё вокруг размыто, зажатый элемент — в фокусе на
 * своём месте, над ним — above (реакции), под ним — menu. Не помещается снизу — всё целиком
 * сдвигается вверх. Тап по размытому фону закрывает.
 */
export function FocusMenu(p: Props) {
  const outer = useSafeAreaInsets();
  return (
    <Modal visible={p.visible} transparent animationType="fade" onRequestClose={p.onClose} statusBarTranslucent>
      {/* Modal — отдельное окно: свои безопасные отступы (снаружи они приходили нулевыми,
          и реакции залезали под часы) и свой корень жестов */}
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>{p.visible ? <Body {...p} outer={outer} /> : null}</GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

function Body({ onClose, anchor, focused, above, menu, align = 'left', outer }: Props & { outer: { top: number; bottom: number } }) {
  const dark = useIsDark();
  const inner = useSafeAreaInsets();
  // больший из отступов окна и экрана: какой-то из них в отдельном окне Modal бывает нулевым
  const insets = { top: Math.max(inner.top, outer.top), bottom: Math.max(inner.bottom, outer.bottom) };
  const win = useWindowDimensions();
  // размер самого окна Modal: на Android с прозрачной строкой состояния оно бывает выше window,
  // а реакции привязаны к нему нижним краем
  const [{ width: W, height: H }, setSize] = useState({ width: win.width, height: win.height });
  const [aboveH, setAboveH] = useState(above ? -1 : 0);
  const [menuH, setMenuH] = useState(-1);
  const [focusH, setFocusH] = useState(-1); // только для режима по центру

  useEffect(() => {
    Keyboard.dismiss();
    tap();
  }, []);

  const minTop = insets.top + 8;
  const maxBottom = H - insets.bottom - 8;
  const ready = aboveH >= 0 && menuH >= 0 && (anchor || focusH >= 0);
  const gap = 8;

  // Появление — прозрачность и масштаб, и только когда раскладка уже посчитана. Не entering:
  // на iOS (Fabric) Reanimated при переносе элемента с идущей entering-анимацией вставляет его
  // заново в рамке первого кадра, когда высоты ещё не измерены, — меню оставалось у часов,
  // реакции — за верхним краем. Переносит Fabric сам: View из одних отступов он схлопывает.
  // прозрачность — ровно, масштаб — пружиной с лёгким перелётом: меню «выпрыгивает» из пальца,
  // как контекстные меню iOS; зажатый элемент чуть «приподнимается» навстречу
  const shown = useSharedValue(0);
  const grow = useSharedValue(0);
  useEffect(() => {
    if (!ready) return;
    shown.set(withTiming(1, { duration: 160 }));
    grow.set(withSpring(1, { damping: 15, stiffness: 300, mass: 0.7 }));
  }, [ready, shown, grow]);
  const pop = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ scale: 0.6 + 0.4 * grow.get() }] }));
  const lift = useAnimatedStyle(() => ({ transform: [{ scale: 0.97 + 0.03 * grow.get() }] }));

  // Раскладка: [реакции] [элемент] [меню]. Элемент — ровно в рамке настоящего (anchor), а не
  // по высоте копии: копия могла разойтись по высоте, и меню наезжало на сообщение.
  let elTop = 0;
  let elH = 0;
  if (ready) {
    if (anchor) {
      const room = maxBottom - minTop - (aboveH ? aboveH + gap : 0) - menuH - gap;
      elH = Math.max(48, Math.min(anchor.height, room)); // длинное сообщение — видна верхняя часть
      elTop = anchor.y;
      const bottom = elTop + elH + gap + menuH;
      if (bottom > maxBottom) elTop -= bottom - maxBottom; // не влезает снизу — поднимаем всё
      const topOfAbove = elTop - (aboveH ? aboveH + gap : 0);
      if (topOfAbove < minTop) elTop += minTop - topOfAbove;
    } else {
      elH = focusH;
      const total = elH + gap + menuH;
      elTop = Math.max(minTop, (H - total) / 2);
    }
  }
  // элемент по центру: ширина карточки и сколько высоты ей остаётся под меню
  const room = { height: Math.max(160, maxBottom - minTop - gap - Math.max(menuH, 0)), width: Math.min(W - 24, 480) };
  // меню — у края своей стороны (свои сообщения справа); у предпросмотра чата — у правого края
  // карточки, как в Telegram. Края — колонки сообщения, а не окна: на планшете чат справа.
  const side = !anchor ? { right: (W - room.width) / 2 } : align === 'left' ? { left: anchor.x + 12 } : { right: W - anchor.x - anchor.width + 12 };
  const edge = 'left' in side ? 'left' : 'right'; // откуда «вырастают» реакции и меню

  return (
    // collapsable={false}: иначе на смене opacity 0 → 1 Fabric схлопывает корень и переносит всё
    // содержимое к новому родителю (с этого переноса и начиналась заморозка меню)
    <View collapsable={false} style={{ flex: 1, opacity: ready ? 1 : 0 }} onLayout={(e) => setSize(e.nativeEvent.layout)}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Закрыть">
        {/* на Android без BlurTargetView expo-blur не размывает (Modal — отдельное окно), а только
            тонирует: светлая подложка почти не отделяла меню — там вместо размытия гуще затемнение */}
        {android ? null : <BlurView intensity={dark ? 40 : 30} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? `rgba(0,0,0,${android ? 0.6 : 0.35})` : `rgba(0,0,0,${android ? 0.35 : 0.12})` }]} />
      </Pressable>

      {above ? (
        // привязка нижним краем: раскрытая сетка реакций растёт вверх, а не наезжает на сообщение,
        // пока её новая высота не пересчитана
        <View onLayout={(e) => setAboveH(e.nativeEvent.layout.height)} style={[styles.abs, side, { bottom: H - elTop + gap }]}>
          <Animated.View style={[pop, { transformOrigin: `bottom ${edge}` }]}>{above}</Animated.View>
        </View>
      ) : null}

      <View
        style={[styles.abs, { top: elTop }, anchor ? { left: anchor.x, width: anchor.width, height: elH, overflow: 'hidden' } : { left: 0, right: 0 }]}
        onLayout={anchor ? undefined : (e) => setFocusH(e.nativeEvent.layout.height)}
      >
        <Animated.View style={lift}>
          <FocusRoom.Provider value={room}>{focused}</FocusRoom.Provider>
        </Animated.View>
      </View>

      <View onLayout={(e) => setMenuH(e.nativeEvent.layout.height)} style={[styles.abs, side, { top: elTop + elH + gap }]}>
        <Animated.View style={[pop, { transformOrigin: `top ${edge}` }]}>{menu}</Animated.View>
      </View>
    </View>
  );
}

/** Карточка меню (стекло) и её строки. */
export function MenuCard({ children, width = 260 }: { children: ReactNode; width?: number }) {
  const c = useColors();
  const dark = useIsDark();
  return (
    <View style={[styles.card, { width, borderColor: c.border, backgroundColor: dark ? 'rgba(21,30,25,0.96)' : 'rgba(255,255,255,0.97)' }]}>{children}</View>
  );
}

export function MenuItem({ icon, label, onPress, danger, right }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; right?: ReactNode }) {
  const c = useColors();
  const color = danger ? c.danger : c.text;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.surface2 }]} accessibilityRole="button">
      <Ionicons name={icon} size={22} color={color} />
      <Text style={{ color, fontSize: 17, flex: 1 }} numberOfLines={2}>
        {label}
      </Text>
      {right}
    </Pressable>
  );
}

export function MenuDivider({ thick }: { thick?: boolean }) {
  const c = useColors();
  return <View style={{ height: thick ? 8 : StyleSheet.hairlineWidth, backgroundColor: thick ? c.surface2 : c.border, opacity: thick ? 0.6 : 1 }} />;
}

const android = Platform.OS === 'android';

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  card: { borderRadius: 22, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', paddingVertical: 4, boxShadow: '0 12px 32px rgba(0, 0, 0, 0.25)' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 18, minHeight: 48, paddingVertical: 10 },
});
