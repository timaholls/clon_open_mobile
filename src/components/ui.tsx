import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { NetImage } from '@/components/NetImage';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { absUrl } from '@/lib/api';
import { useColors } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

const LETTER_BG = ['#1f6f4a', '#2563eb', '#9333ea', '#c2410c', '#0e7490', '#be185d', '#4d7c0f'];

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
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size * 0.3,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: filled ? c.accentFill : c.surface2,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={name} size={size * 0.5} color={color ?? (filled ? c.onAccent : c.text)} />
    </Pressable>
  );
}

export type SheetAction = { label: string; icon: IconName; onPress: () => void; danger?: boolean };

/** Нижняя шторка действий — как «Действия» в прототипе. */
/** Сама шторка: нижний отступ — по окну Modal (внутри своего SafeAreaProvider). */
function SheetPanel({ children }: { children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      entering={SlideInDown.springify(350).dampingRatio(1)}
      style={[styles.sheet, { marginTop: 'auto', backgroundColor: c.surface, paddingBottom: insets.bottom + 12 }]}
    >
      {children}
    </Animated.View>
  );
}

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
  // Действие — когда шторка закроется. iOS не показывает Alert/пикер/другую Modal, пока эта
  // закрывается. На Android шторка — диалог поверх экрана: системный выбор фото, файла или запрос
  // разрешения, запущенные, пока он гаснет, терялись молча — люди жали по нескольку раз, пока не
  // срабатывало. Поэтому ждём onDismiss, а если его не будет — затухание (~300 мс).
  const pending = useRef<(() => void) | null>(null);
  const flush = () => {
    const fn = pending.current;
    pending.current = null; // один раз: и onDismiss, и таймер
    fn?.();
  };
  const run = (fn: () => void) => {
    if (!visible) return; // при затухании видно прежнее содержимое — второе нажатие не подменяет действие
    onClose();
    pending.current = fn;
    if (Platform.OS !== 'ios') setTimeout(flush, 350);
  };
  // iOS рисует Modal до onDismiss, а вызывающие очищают содержимое вместе с закрытием —
  // показываем последнее открытое, иначе шторка схлопывается во время затухания.
  const [shown, setShown] = useState({ title, actions, children });
  if (visible && (shown.title !== title || shown.actions !== actions || shown.children !== children)) setShown({ title, actions, children });
  // прозрачная Modal на iOS не убирает клавиатуру — она закрыла бы низ шторки
  useEffect(() => {
    if (visible) Keyboard.dismiss();
  }, [visible]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      onDismiss={flush}
    >
      {/* Modal — отдельное окно: отступы считаем для него. С отступами основного экрана на Android
          под шторкой оставалась пустая полоса высотой с системную панель */}
      <SafeAreaProvider>
        {/* затемнение — под всей шторкой (и под скруглёнными углами), а не до её верхнего края */}
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityLabel="Закрыть" />
        {/* затемнение проявляется, шторка выезжает пружиной без перелёта — как системные шторки */}
        <SheetPanel>
          <View style={[styles.grabber, { backgroundColor: c.border }]} />
          {shown.title ? <Text style={[styles.sheetTitle, { color: c.text }]}>{shown.title}</Text> : null}
          {shown.children}
          {shown.actions?.map((a) => (
            <Pressable
              key={a.label}
              onPress={() => run(a.onPress)}
              style={({ pressed }) => [styles.action, { borderBottomColor: c.border, opacity: pressed ? 0.6 : 1 }]}
            >
              <View style={[styles.actionIcon, { backgroundColor: c.surface2 }]}>
                <Ionicons name={a.icon} size={18} color={a.danger ? c.danger : c.accent} />
              </View>
              <Text style={{ flex: 1, fontSize: 16, color: a.danger ? c.danger : c.text }}>{a.label}</Text>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </Pressable>
          ))}
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.close, { backgroundColor: c.surface2, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={{ color: c.text, fontWeight: '600', fontSize: 16 }}>Закрыть</Text>
          </Pressable>
        </SheetPanel>
      </SafeAreaProvider>
    </Modal>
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
      <View style={[styles.emptyIcon, { backgroundColor: c.surface2 }]}>
        <Ionicons name={icon} size={30} color={c.accent} />
      </View>
      <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', marginTop: 16, textAlign: 'center' }}>{title}</Text>
      {text ? <Text style={{ color: c.textMuted, fontSize: 14, marginTop: 6, textAlign: 'center' }}>{text}</Text> : null}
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
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '700', fontSize: 16 }}>{title}</Text>}
    </Pressable>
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
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  right?: ReactNode;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, opacity: pressed ? 0.6 : 1 }]}
    >
      <Ionicons name={icon} size={20} color={danger ? c.danger : c.accent} />
      <Text style={{ flex: 1, fontSize: 16, color: danger ? c.danger : c.text }}>{label}</Text>
      {value ? <Text style={{ color: c.textMuted, fontSize: 14 }}>{value}</Text> : null}
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={c.textMuted} /> : null)}
    </Pressable>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const c = useColors();
  return <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>{children}</View>;
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 8 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginBottom: 12 },
  sheetTitle: { fontSize: 22, fontWeight: '800', marginBottom: 8 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  actionIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  close: { marginTop: 16, height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  emptyIcon: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  button: { height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  section: { fontSize: 12, fontWeight: '700', letterSpacing: 1.2, marginTop: 24, marginBottom: 8, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
});

/** Шапка вложенных экранов: назад + заголовок + действие справа. */
export function ScreenHeader({ title, right, onBack }: { title: string; right?: ReactNode; onBack?: () => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}>
      <Pressable
        onPress={onBack ?? (() => router.back())}
        hitSlop={10}
        accessibilityLabel="Назад"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Ionicons name="chevron-back" size={26} color={c.text} />
      </Pressable>
      <Text style={{ flex: 1, color: c.text, fontSize: 18, fontWeight: '700' }} numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
}
