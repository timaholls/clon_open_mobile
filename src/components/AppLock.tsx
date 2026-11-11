import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, Keyboard, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { Button } from '@/components/ui';
import { useSettings } from '@/lib/settings';
import { useColors, useIsDark } from '@/lib/theme';

// Сколько можно пробыть в фоне без повторной проверки (переключились в почту и обратно — не спрашиваем).
const GRACE_MS = 60_000;

// Холодный старт проверяется один раз на процесс. Не в ref: корень перемонтирует AppLock при смене
// сервера. А включение настройки и вход по паролю — не повод сразу просить Face ID.
let coldStartChecked = false;

/**
 * Блокировка по Face ID / отпечатку (настройка «Блокировка приложения») и скрытие экрана:
 * пока приложение неактивно (переключатель приложений, шторка), поверх — размытие, а не переписка.
 */
export function AppLock({ active }: { active: boolean }) {
  const c = useColors();
  const dark = useIsDark();
  const { lock, ready } = useSettings();
  const [locked, setLocked] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const leftAt = useRef(0);
  const enabled = active && lock && Platform.OS !== 'web'; // в браузере биометрии нет

  const unlock = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Вход в ChatCom', cancelLabel: 'Отмена' });
      if (r.success) setLocked(false);
    })().finally(() => {
      setBusy(false);
    });
  }, [busy]);

  // холодный старт с включённой блокировкой; дальше блокирует только возврат из фона
  useEffect(() => {
    if (!ready || coldStartChecked) return;
    coldStartChecked = true;
    if (enabled) setLocked(true);
  }, [ready, enabled]);

  useEffect(() => {
    if (!enabled) {
      setLocked(false);
      setHidden(false);
      return;
    }
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        setHidden(false);
        if (leftAt.current && Date.now() - leftAt.current > GRACE_MS) setLocked(true);
        leftAt.current = 0;
      } else {
        setHidden(true);
        if (s === 'background' && !leftAt.current) leftAt.current = Date.now();
      }
    });
    return () => sub.remove();
  }, [enabled]);

  // запрос биометрии сразу — но один раз на блокировку: окно Face ID само делает приложение
  // неактивным, и после «Отмены» запрос иначе повторялся бы по кругу (дальше — кнопкой)
  const prompted = useRef(false);
  const unlockOnce = useEffectEvent(() => unlock());
  useEffect(() => {
    if (!locked) {
      prompted.current = false;
      return;
    }
    Keyboard.dismiss(); // на iOS клавиатура в своём окне — осталась бы над замком и печатала в поле под ним
    if (!hidden && !prompted.current) {
      prompted.current = true;
      unlockOnce();
    }
  }, [locked, hidden]);

  if (!enabled || (!locked && !hidden)) return null;
  const content = (
    <View style={StyleSheet.absoluteFill} pointerEvents={locked ? 'auto' : 'none'}>
      <BlurView intensity={60} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      {locked ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.bg }]}>
          <View style={[styles.logo, { backgroundColor: c.accentFill }]}>
            <Ionicons name="lock-closed" size={30} color="#fff" />
          </View>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '700', marginTop: 16 }}>ChatCom заблокирован</Text>
          <View style={{ marginTop: 24, alignSelf: 'stretch' }}>
            <Button title="Разблокировать" onPress={unlock} loading={busy} />
          </View>
        </View>
      ) : null}
    </View>
  );
  // Поверх всего, включая открытые <Modal> и модальные экраны: простой View корня оказывался под
  // ними, и они оставались доступны без Face ID (и видны в переключателе приложений).
  // iOS — слой прямо в окне: <Modal> из корня не покажется, пока корень уже показывает другой
  // модальный экран (UIKit не презентует второй раз с того же контроллера).
  // Android — свой Dialog: показанный позже ложится выше прежних; «Назад» замок не закрывает.
  return Platform.OS === 'ios' ? (
    <FullWindowOverlay>{content}</FullWindowOverlay>
  ) : (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
      {content}
    </Modal>
  );
}

/** Можно ли включить блокировку на этом телефоне (есть датчик и он настроен). */
export async function canUseLock() {
  if (Platform.OS === 'web') return false;
  return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  logo: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
