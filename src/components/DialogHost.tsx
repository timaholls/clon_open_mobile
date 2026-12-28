import { useEffect, useState } from 'react';
import { Alert, Modal, Platform, Pressable, StyleSheet, Text, View, type AlertButton } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { Press } from '@/components/Press';
import { fail, tick } from '@/lib/haptics';
import { motion, radius, shadow, useColors } from '@/lib/theme';

type Dialog = { key: number; title: string; message?: string; buttons: AlertButton[] };

let queue: Dialog[] = [];
let key = 0;
let notify: ((q: Dialog[]) => void) | null = null;
const setQueue = (q: Dialog[]) => {
  queue = q;
  notify?.(q);
};

// На Android Alert.alert — окно системы: свои шрифты и цвета у каждого производителя, без анимации
// приложения. Рисуем его сами; код экранов по-прежнему зовёт Alert.alert. На iOS системное окно —
// родное и красивое, к тому же <Modal> из корня не покажется поверх открытого модального экрана.
const system = Alert.alert;
if (Platform.OS === 'android') {
  Alert.alert = (title: string, message?: string, buttons?: AlertButton[], options?: Parameters<typeof system>[3]) => {
    if (!notify) return system(title, message, buttons, options); // корень ещё не нарисован
    setQueue([...queue, { key: ++key, title, message, buttons: buttons?.length ? buttons : [{ text: 'Понятно' }] }]);
  };
}

/** Окна Alert.alert на Android — по одному, в порядке вызова. Ставится в корень один раз. */
export function DialogHost() {
  const [list, setList] = useState(queue);
  useEffect(() => {
    notify = setList;
    return () => {
      notify = null;
    };
  }, []);
  const d = list[0];
  return d ? <DialogWindow key={d.key} d={d} /> : null;
}

const CLOSE_MS = 120;

function DialogWindow({ d }: { d: Dialog }) {
  const c = useColors();
  const [closing, setClosing] = useState(false);
  const shown = useSharedValue(0);
  const grow = useSharedValue(0);
  // сообщение об ошибке отзывается иначе, чем вопрос
  const notice = d.buttons.length === 1;
  useEffect(() => {
    if (notice) fail();
    else tick();
    shown.set(withTiming(1, { duration: 140 }));
    grow.set(withSpring(1, motion.pop));
  }, [notice, shown, grow]);

  const pick = (b?: AlertButton) => {
    if (closing) return;
    setClosing(true);
    shown.set(withTiming(0, { duration: CLOSE_MS }));
    grow.set(withTiming(0.4, { duration: CLOSE_MS }));
    // действие — когда окно ушло: оно само может открыть следующее или системный выбор файла
    setTimeout(() => {
      setQueue(queue.filter((x) => x.key !== d.key));
      b?.onPress?.();
    }, CLOSE_MS);
  };
  // тап мимо и «назад» — то же, что «Отмена»; без неё закрывается только простое сообщение
  const cancel = d.buttons.find((b) => b.style === 'cancel');
  const dismiss = () => {
    if (cancel || notice) pick(cancel ?? d.buttons[0]);
  };

  const dim = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const card = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ scale: 0.86 + 0.14 * grow.get() }] }));
  // в ряд — две короткие кнопки, иначе столбиком
  const column = d.buttons.length > 2 || d.buttons.some((b) => (b.text ?? '').length > 14);

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={dismiss}>
      <View style={styles.wrap} pointerEvents={closing ? 'none' : 'auto'}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dim]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} accessibilityLabel="Закрыть" />
        </Animated.View>
        <Animated.View accessibilityViewIsModal accessibilityRole="alert" style={[styles.card, { backgroundColor: c.surface }, card]}>
          <Text style={[styles.title, { color: c.text }]}>{d.title}</Text>
          {d.message ? <Text style={[styles.message, { color: c.textMuted }]}>{d.message}</Text> : null}
          <View style={[styles.buttons, column && styles.column]}>
            {d.buttons.map((b, i) => {
              const quiet = b.style === 'cancel';
              const danger = b.style === 'destructive';
              return (
                <Press
                  key={i}
                  onPress={() => pick(b)}
                  scaleTo={0.96}
                  accessibilityRole="button"
                  style={[styles.button, !column && { flex: 1 }, { backgroundColor: quiet || column ? c.surface2 : danger ? c.danger : c.accentFill }]}
                >
                  <Text style={[styles.buttonText, { color: quiet ? c.text : column ? (danger ? c.danger : c.accent) : '#fff' }]} numberOfLines={2}>
                    {b.text || 'OK'}
                  </Text>
                </Press>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  dim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  card: { width: '100%', maxWidth: 340, borderRadius: radius.xl, padding: 20, boxShadow: shadow.floating },
  title: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  message: { fontSize: 15.5, lineHeight: 21, marginTop: 8 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 20 },
  column: { flexDirection: 'column', gap: 8 },
  button: { minHeight: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 15.5, fontWeight: '700', textAlign: 'center' },
});
