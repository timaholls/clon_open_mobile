import { LinearGradient } from 'expo-linear-gradient';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type DimensionValue, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { chatRowStyle } from '@/components/ChatRow';
import { useLowMotion } from '@/lib/motion';
import { useColors, useIsDark } from '@/lib/theme';

// Скелетоны повторяют геометрию настоящих строк — при подмене данными ничего не прыгает.
// Перелив — одна анимация на группу, на UI-потоке; при «уменьшении движения» блоки статичны.
const Sweep = createContext<SharedValue<number> | null>(null);
const AnimatedGradient = Animated.createAnimatedComponent(LinearGradient);
const CLEAR = 'rgba(255,255,255,0)'; // не 'transparent': переход к нему серит блик

type Layout = { style?: StyleProp<ViewStyle>; onLayout?: (e: LayoutChangeEvent) => void };

/**
 * Группа блоков. Не появляется, если данные пришли быстрее 180 мс.
 * style/onLayout пробрасываются: перевёрнутый список (inverted) кладёт сюда свой переворот — свой transform не ставить.
 */
export function Skeleton({ children, style, onLayout }: Layout & { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const reduce = useLowMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 180);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!shown || reduce) return;
    p.set(withRepeat(withTiming(1, { duration: 1300, easing: Easing.linear }), -1));
    return () => cancelAnimation(p);
  }, [shown, reduce, p]);
  if (!shown) return null;
  return (
    // без entering/exiting: layout-анимации внутри экрана во время перехода native-stack залипали
    // (призрак скелетона поверх контента) — экран оставался пустым до переоткрытия
    <View style={style} onLayout={onLayout} accessible accessibilityLabel="Загрузка">
      <Sweep.Provider value={reduce ? null : p}>{children}</Sweep.Provider>
    </View>
  );
}

export function Bone({ w, h, r = 6, style }: { w: DimensionValue; h?: DimensionValue; r?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const p = useContext(Sweep);
  return (
    <View style={[{ width: w, height: h, borderRadius: r, backgroundColor: c.border, overflow: 'hidden' }, style]}>
      {p ? <Shine p={p} /> : null}
    </View>
  );
}

/** Мягкий блик шириной 60% блока проходит по нему слева направо. */
function Shine({ p }: { p: SharedValue<number> }) {
  const hl = useIsDark() ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.6)';
  const w = useSharedValue(0);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: (p.get() * 2 - 1) * w.get() }] }));
  return (
    <AnimatedGradient
      colors={[CLEAR, hl, CLEAR]}
      locations={[0.2, 0.5, 0.8]}
      start={{ x: 0, y: 0.5 }}
      end={{ x: 1, y: 0.5 }}
      onLayout={(e: LayoutChangeEvent) => w.set(e.nativeEvent.layout.width)}
      style={[StyleSheet.absoluteFill, move]}
    />
  );
}

// разная длина строк — чтобы не выглядело одинаковыми полосками
const LONG = ['55%', '40%', '68%', '46%', '62%', '50%', '70%', '44%', '58%'] as const;
const TEXT = ['80%', '66%', '90%', '72%', '60%', '86%', '70%', '84%', '64%'] as const;
const SHORT = ['34%', '48%', '28%', '42%', '38%', '30%', '46%', '36%', '40%'] as const;

/** Список чатов: строки ChatRow (аватар 52, имя и время, превью). */
export function ChatListSkeleton() {
  const c = useColors();
  return (
    <Skeleton>
      {LONG.map((w, i) => (
        <View key={i} style={[chatRowStyle, { borderBottomColor: c.border }]}>
          <Bone w={52} h={52} r={26} />
          <View style={{ flex: 1, gap: 10 }}>
            <View style={styles.line}>
              <Bone w={w} h={14} />
              <Bone w={34} h={10} style={{ marginLeft: 'auto' }} />
            </View>
            <Bone w={TEXT[i]} h={12} />
          </View>
        </View>
      ))}
    </Skeleton>
  );
}

/** Строки «аватар + две строки текста»; rowStyle — стиль настоящей строки экрана, radius — для квадратных иконок. */
export function RowsSkeleton({
  count = 8,
  avatar,
  rowStyle,
  radius,
  header,
}: {
  count?: number;
  avatar: number;
  rowStyle?: StyleProp<ViewStyle>;
  radius?: number;
  /** место под подпись секции над списком (как «СОТРУДНИКИ · N» в контактах) */
  header?: boolean;
}) {
  const c = useColors();
  return (
    <Skeleton>
      {header ? <Bone w={120} h={12} style={{ marginLeft: 16, marginTop: 18, marginBottom: 7 }} /> : null}
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.row, rowStyle, { borderBottomColor: c.border }]}>
          <Bone w={avatar} h={avatar} r={radius ?? avatar / 2} />
          <View style={{ flex: 1, gap: 8 }}>
            <Bone w={LONG[i % LONG.length]} h={14} />
            <Bone w={SHORT[i % SHORT.length]} h={12} />
          </View>
        </View>
      ))}
    </Skeleton>
  );
}

const BUBBLES = ['62%', '44%', '70%', '36%', '56%', '48%', '66%', '40%'] as const;

/** Переписка: пузыри по очереди слева и справа. Для ListEmptyComponent перевёрнутого списка. */
export function MessagesSkeleton({ style, onLayout }: Layout) {
  return (
    <Skeleton style={style} onLayout={onLayout}>
      {BUBBLES.map((w, i) => (
        <View key={i} style={[styles.bubbleWrap, { alignItems: i % 2 ? 'flex-end' : 'flex-start' }]}>
          <Bone w={w} h={i % 4 === 3 ? 58 : 38} r={18} />
        </View>
      ))}
    </Skeleton>
  );
}

/** Профиль: аватар 104, имя, статус, кнопка, карточка. Класть в контейнер экрана с отступом 16. */
export function ProfileSkeleton() {
  return (
    <Skeleton style={{ alignItems: 'center' }}>
      <Bone w={104} h={104} r={52} />
      <Bone w="50%" h={24} style={{ marginTop: 14 }} />
      <Bone w="30%" h={14} style={{ marginTop: 8 }} />
      <Bone w="100%" h={52} r={14} style={{ marginTop: 20 }} />
      <Bone w="100%" h={104} r={18} style={{ marginTop: 40 }} />
    </Skeleton>
  );
}

/** Сетка «Медиа» — те же размеры ячеек, что в AttachmentsTabs. */
export function AttachmentGridSkeleton() {
  return (
    <Skeleton style={styles.grid}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Bone key={i} w="32.8%" r={6} style={{ aspectRatio: 1 }} />
      ))}
    </Skeleton>
  );
}

/** Шапка чата, о котором ещё ничего не известно: аватар 40 и название. Место держит сразу — шапка не прыгает. */
export function HeaderSkeleton() {
  return (
    <View style={styles.header}>
      <Skeleton style={styles.headerInner}>
        <Bone w={40} h={40} r={20} />
        <Bone w="40%" h={16} />
      </Skeleton>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  bubbleWrap: { paddingHorizontal: 12, paddingVertical: 2 },
  // flex-start: при stretch Yoga растягивал клетки по высоте строки и aspectRatio давал высоту 0
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, alignItems: 'flex-start' },
  header: { flex: 1, height: 40 },
  headerInner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
});
