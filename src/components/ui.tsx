import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import Animated, { Easing, Extrapolation, Keyframe, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { BottomSheet, Host } from '@expo/ui';
import { NetImage } from '@/components/NetImage';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { tick } from '@/lib/hooks';
import { useLowMotion } from '@/lib/motion';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { absUrl } from '@/lib/api';
import { motion, radius, shadow, useColors, useIsDark } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Кнопка, которая под пальцем чуть сжимается на пружине (UI-поток) — отклик «дорогих» приложений. */
export function ScalePress({ style, scaleTo = 0.94, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; scaleTo?: number }) {
  const s = useSharedValue(1);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(e) => {
        s.set(withSpring(scaleTo, motion.press));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.set(withSpring(1, motion.press));
        onPressOut?.(e);
      }}
      style={[style, anim]}
    />
  );
}

const LETTER_BG = ['#1f6f4a', '#2563eb', '#9333ea', '#c2410c', '#0e7490', '#be185d', '#4d7c0f'];

// блик сверху и тень снизу поверх цвета буквы — кружок «объёмный», а не плоский; CSS-фон одного View
const SHINE = 'linear-gradient(160deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 55%, rgba(0,0,0,0.16) 100%)';
const AVATAR_SHINE: ViewStyle = Platform.OS === 'web' ? ({ backgroundImage: SHINE } as object as ViewStyle) : { experimental_backgroundImage: SHINE };

export function Avatar({
  url,
  thumb,
  letter,
  size = 48,
  online,
  seed = 0,
  icon,
}: {
  url?: string | null;
  /** миниатюра 192 px с сервера (avatar_thumb_url) — в списках вместо оригинала до 5 МБ */
  thumb?: string | null;
  letter?: string;
  size?: number;
  online?: boolean;
  seed?: number;
  icon?: IconName;
}) {
  const c = useColors();
  const src = absUrl(url);
  const placeholder = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: icon ? c.accentFill : LETTER_BG[Math.abs(seed) % LETTER_BG.length],
        alignItems: 'center',
        justifyContent: 'center',
        ...AVATAR_SHINE,
      }}
    >
      {icon ? (
        <Ionicons name={icon} size={size * 0.45} color="#fff" />
      ) : (
        <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.4 }}>{(letter || '?').toUpperCase()}</Text>
      )}
    </View>
  );
  return (
    <View style={{ width: size, height: size }}>
      {src ? (
        // кэш в памяти: повторный показ без чтения с диска (без enforceEarlyResizing — на iOS
        // неквадратное фото декодируется «вписанным» и под cover мылится)
        // маленьким кружкам — миниатюра (оригинал как запасной), большим (профиль) — сразу оригинал;
        // не загрузилось ни то ни другое (нет файла, нет сети) — буква, а не серая иконка
        <NetImage
          uris={size <= 96 ? [absUrl(thumb), src] : [src]}
          style={{ width: size, height: size, borderRadius: size / 2 }}
          contentFit="cover"
          cachePolicy="memory-disk"
          fallback={placeholder}
        />
      ) : (
        placeholder
      )}
      {online ? (
        <View
          style={{
            position: 'absolute',
            right: 1,
            bottom: 1,
            width: size * 0.26,
            height: size * 0.26,
            borderRadius: size,
            backgroundColor: c.online,
            borderWidth: 2,
            borderColor: c.bg,
          }}
        />
      ) : null}
    </View>
  );
}

export function IconButton({
  name,
  onPress,
  filled,
  size = 40,
  color,
  disabled,
  label,
}: {
  name: IconName;
  onPress?: () => void;
  filled?: boolean;
  size?: number;
  color?: string;
  disabled?: boolean;
  label: string;
}) {
  const c = useColors();
  return (
    <ScalePress
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      scaleTo={0.88}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2, // круглые, как системные кнопки iOS 26
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: filled ? c.accentFill : c.surface2,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Ionicons name={name} size={size * 0.5} color={color ?? (filled ? c.onAccent : c.text)} />
    </ScalePress>
  );
}

export type SheetAction = { label: string; icon: IconName; onPress: () => void; danger?: boolean };

/**
 * Нижняя шторка действий — системная (@expo/ui BottomSheet): SwiftUI-шторка на iOS, Material 3 —
 * на Android. Свайп вниз, тап мимо и «назад» закрывают её сами; содержимое — обычные RN-элементы.
 */
export function Sheet({
  visible,
  onClose,
  title,
  actions,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  actions?: SheetAction[];
  children?: ReactNode;
}) {
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  // Действие — когда шторка уедет: iOS не покажет Alert/пикер/другую шторку поверх уходящей, а на
  // Android системный выбор фото или файла, запущенный во время ухода, терялся молча.
  const run = (fn: () => void) => {
    if (!visible) return; // при уходе видно прежнее содержимое — второе нажатие не подменяет действие
    onClose();
    setTimeout(fn, Platform.OS === 'ios' ? 450 : 350);
  };
  // вызывающие очищают содержимое вместе с закрытием — пока шторка уезжает, показываем последнее
  const [shown, setShown] = useState({ title, actions, children });
  if (visible && (shown.title !== title || shown.actions !== actions || shown.children !== children)) setShown({ title, actions, children });
  // нативная часть — только после первого открытия: на экране бывает по нескольку шторок
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  // клавиатура закрыла бы низ шторки
  useEffect(() => {
    if (visible) Keyboard.dismiss();
  }, [visible]);
  if (!mounted) return null;
  return (
    <Host colorScheme={dark ? 'dark' : 'light'} style={styles.sheetHost}>
      <BottomSheet
        isPresented={visible}
        onDismiss={onClose}
        containerColor={c.surface}
        // Android рисует шторку до низа экрана — содержимое поднимаем над системной панелью
        contentPadding={{ left: 16, right: 16, top: 4, bottom: 16 + (Platform.OS === 'android' ? insets.bottom : 0) }}
      >
        <View>
          {shown.title ? <Text style={[styles.sheetTitle, { color: c.text }]}>{shown.title}</Text> : null}
          {shown.children}
          {shown.actions?.length ? (
            <View style={[styles.actions, { backgroundColor: c.surface2 }]}>
              {shown.actions.map((a, i) => (
                <Pressable
                  key={a.label}
                  onPress={() => run(a.onPress)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.action, pressed && { backgroundColor: c.border }]}
                >
                  <Ionicons name={a.icon} size={22} color={a.danger ? c.danger : c.accent} />
                  <Text style={{ flex: 1, fontSize: 16.5, color: a.danger ? c.danger : c.text }}>{a.label}</Text>
                  {i ? <View style={[styles.actionSep, { backgroundColor: c.border }]} /> : null}
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      </BottomSheet>
    </Host>
  );
}

export function Center({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }, style]}>{children}</View>;
}

export function Loading() {
  const c = useColors();
  return (
    <Center style={{ backgroundColor: c.bg }}>
      <ActivityIndicator color={c.accent} />
    </Center>
  );
}

export function Empty({ icon, title, text, children }: { icon: IconName; title: string; text?: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <Center>
      <View style={[styles.emptyIcon, { backgroundColor: `${c.accent}1f` }]}>
        <Ionicons name={icon} size={34} color={c.accent} />
      </View>
      <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3, marginTop: 18, textAlign: 'center' }}>{title}</Text>
      {text ? <Text style={{ color: c.textMuted, fontSize: 15, lineHeight: 21, marginTop: 6, textAlign: 'center', maxWidth: 300 }}>{text}</Text> : null}
      {children}
    </Center>
  );
}

/** Ошибка загрузки с повтором — как экран «Чат не открылся». */
export function ErrorState({ text, onRetry }: { text?: string; onRetry?: () => unknown }) {
  const c = useColors();
  return (
    <Empty icon="cloud-offline-outline" title="Не удалось загрузить" text={text}>
      {onRetry ? (
        <Pressable
          onPress={() => onRetry()}
          hitSlop={8}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginTop: 16, opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={{ color: c.accent, fontWeight: '700' }}>Повторить</Text>
        </Pressable>
      ) : null}
    </Empty>
  );
}

export function Button({
  title,
  onPress,
  loading,
  disabled,
  kind = 'primary',
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  kind?: 'primary' | 'secondary' | 'danger';
}) {
  const c = useColors();
  const bg = kind === 'primary' ? c.accentFill : c.surface2;
  const fg = kind === 'primary' ? c.onAccent : kind === 'danger' ? c.danger : c.text;
  return (
    <ScalePress
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      scaleTo={0.97}
      style={[styles.button, { backgroundColor: bg, opacity: disabled ? 0.5 : 1 }]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '700', fontSize: 16 }}>{title}</Text>}
    </ScalePress>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const c = useColors();
  return <Text style={[styles.section, { color: c.textMuted }]}>{children.toUpperCase()}</Text>;
}

export function Row({
  icon,
  label,
  value,
  onPress,
  danger,
  right,
  tint,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  right?: ReactNode;
  /** цвет плитки под иконкой (как в системных настройках); по умолчанию — акцент */
  tint?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surface2 }]}
    >
      <View style={[styles.rowIcon, { backgroundColor: danger ? c.danger : (tint ?? c.accentFill) }]}>
        <Ionicons name={icon} size={17} color="#fff" />
      </View>
      <Text style={{ flex: 1, fontSize: 16, color: danger ? c.danger : c.text }}>{label}</Text>
      {value ? <Text style={{ color: c.textMuted, fontSize: 15 }}>{value}</Text> : null}
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={c.textMuted} /> : null)}
      {/* разделитель сверху от текста; у первой строки его срезает край карточки */}
      <View style={[styles.rowSep, { backgroundColor: c.border }]} />
    </Pressable>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const c = useColors();
  // без рамки: группу выделяет фон, как в системных настройках
  return (
    <View style={[styles.card, { backgroundColor: c.surface }]}>
      {/* сдвиг на толщину линии: разделитель первой строки уходит за край и срезается */}
      <View style={{ marginTop: -StyleSheet.hairlineWidth }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheetHost: { position: 'absolute', width: 0, height: 0 },
  sheetTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, marginBottom: 12, marginHorizontal: 6 },
  actions: { borderRadius: radius.lg, borderCurve: 'continuous', overflow: 'hidden' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, minHeight: 52 },
  actionSep: { position: 'absolute', top: 0, left: 52, right: 0, height: StyleSheet.hairlineWidth },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  button: { height: 52, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  section: { fontSize: 13, fontWeight: '600', letterSpacing: 0.4, marginTop: 22, marginBottom: 7, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, minHeight: 48, paddingVertical: 6 },
  rowIcon: { width: 30, height: 30, borderRadius: 8, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  rowSep: { position: 'absolute', top: 0, left: 58, right: 0, height: StyleSheet.hairlineWidth },
  card: { borderRadius: radius.lg, borderCurve: 'continuous', overflow: 'hidden' },
});

/** Шапка вложенных экранов: круглая «назад», заголовок по центру, действие справа (как в iOS 26). */
export function ScreenHeader({ title, right, onBack }: { title: string; right?: ReactNode; onBack?: () => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, minHeight: 56 }}>
      <View style={{ width: 44 }}>
        <IconButton name="chevron-back" label="Назад" size={44} onPress={onBack ?? (() => router.back())} />
      </View>
      <Text style={{ flex: 1, color: c.text, fontSize: 17, fontWeight: '700', letterSpacing: -0.2, textAlign: 'center' }} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      {/* справа — то же место, что у «назад»: заголовок остаётся ровно по центру */}
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

/** Заголовок вкладки с кнопкой справа — обычного размера, в строке с кнопкой. */
export function LargeTitle({ title, right }: { title: string; right?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 4, minHeight: 56 }}>
      <Text style={{ color: c.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 }} accessibilityRole="header">
        {title}
      </Text>
      {right}
    </View>
  );
}

/** Поле поиска — капсула с лупой и «очистить». */
export function SearchField({ value, onChange, placeholder, style }: { value: string; onChange: (v: string) => void; placeholder: string; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, paddingHorizontal: 14, height: 42, borderRadius: radius.full, backgroundColor: c.surface2 }, style]}>
      <Ionicons name="search" size={18} color={c.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.textMuted}
        style={{ flex: 1, color: c.text, fontSize: 16, paddingVertical: 0 }}
        returnKeyType="search"
        accessibilityLabel={placeholder}
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Очистить поиск">
          <Ionicons name="close-circle" size={18} color={c.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Сегменты (как UISegmentedControl): светлая «таблетка» переезжает под выбранный пункт на пружине. */
export function Segmented<K extends string>({ items, value, onChange }: { items: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void }) {
  const c = useColors();
  const reduce = useLowMotion();
  const [w, setW] = useState(0);
  const slot = w / items.length;
  const index = Math.max(0, items.findIndex(([k]) => k === value));
  const x = useSharedValue(0);
  useEffect(() => {
    if (slot) x.set(reduce ? index * slot : withSpring(index * slot, motion.glide));
  }, [index, slot, reduce, x]);
  const lens = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <View style={[segStyles.track, { backgroundColor: c.surface2 }]} onLayout={(e) => setW(e.nativeEvent.layout.width - 6)} accessibilityRole="tablist">
      {slot ? <Animated.View style={[segStyles.thumb, { width: slot, backgroundColor: c.surface, boxShadow: shadow.raised }, lens]} /> : null}
      {items.map(([k, label]) => {
        const on = k === value;
        return (
          <Pressable
            key={k}
            onPress={() => {
              if (!on) tick();
              onChange(k);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={segStyles.item}
          >
            <Text style={{ color: on ? c.text : c.textMuted, fontWeight: on ? '700' : '500', fontSize: 14 }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const segStyles = StyleSheet.create({
  track: { flexDirection: 'row', height: 38, borderRadius: radius.full, padding: 3 },
  thumb: { position: 'absolute', top: 3, bottom: 3, left: 3, borderRadius: radius.full },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

/**
 * Крупный заголовок, который уезжает с прокруткой, а вместо него проявляется маленький по центру
 * на сплошной полосе. Только прозрачность — без пересчёта раскладки на каждом кадре.
 * Список — Animated.ScrollView / Animated.FlatList с onScroll отсюда; bar — последним в экране.
 */
export function useCollapsingTitle(title: string) {
  const c = useColors();
  const y = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    y.set(e.contentOffset.y);
  });
  const shown = useAnimatedStyle(() => ({ opacity: interpolate(y.get(), [30, 52], [0, 1], Extrapolation.CLAMP) }));
  const bar = (
    <Animated.View pointerEvents="none" style={[collapseStyles.bar, { borderBottomColor: c.border, backgroundColor: c.bg }, shown]}>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }} numberOfLines={1}>
        {title}
      </Text>
    </Animated.View>
  );
  return { onScroll, bar };
}

const collapseStyles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

/**
 * Скелетон сменяется содержимым мягко: оно проявляется за 0,24 с. Только если экран открылся
 * без данных (со скелетоном); из кэша — сразу, без мигания.
 */
export function useReveal(ready: boolean) {
  const [startedEmpty] = useState(!ready);
  const o = useSharedValue(1);
  useEffect(() => {
    if (ready && startedEmpty) o.set(withSequence(withTiming(0, { duration: 0 }), withTiming(1, { duration: 240 })));
  }, [ready, startedEmpty, o]);
  return useAnimatedStyle(() => ({ opacity: o.get() }));
}

/** Крупный аватар профиля «прилетает» из шапки чата: вырастает от маленького сверху справа. */
export const AVATAR_IN = new Keyframe({
  0: { opacity: 0, transform: [{ translateX: 60 }, { translateY: -40 }, { scale: 0.45 }] },
  100: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }], easing: Easing.out(Easing.cubic) },
}).duration(320);

/** Диалог по центру появляется как системный: из чуть меньшего размера с лёгкой пружиной. */
export const DIALOG_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.out(Easing.back(1.4)) },
}).duration(240);
