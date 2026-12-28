import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Appearance, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppLock } from '@/components/AppLock';
import { CALL, MODAL, RootStack, stackOptions } from '@/components/RootStack';
import { ScreenError } from '@/components/ScreenError';
import { CallHost } from '@/components/CallHost';
import { DialogHost } from '@/components/DialogHost';
import { Loading } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth';
import { openCallFromPush } from '@/lib/calls';
import { loadEmojiFont, useEmojiFontReady } from '@/lib/emojiFont';
import { loadLines } from '@/lib/lines';
import { loadNotices } from '@/lib/notices';
import { hydrateChats, initChatsSync, loadChats, resetChats, useChatsSelector } from '@/lib/chats';
import { setMonitoringUser, useMonitorNavigation, withMonitoring } from '@/lib/monitoring';
import { useLowMotion } from '@/lib/motion';
import { go, openChat } from '@/lib/nav';
import { loadOutbox, resetOutbox } from '@/lib/outbox';
import { warmUp } from '@/lib/prefetch';
import { callIdFromNotification, chatIdFromNotification, handleNotificationAction, registerPush } from '@/lib/push';
import { useIncomingLinks } from '@/lib/links';
import '@/lib/webAlert';
import { SettingsProvider, useSettings } from '@/lib/settings';
import { useColors, useIsDark } from '@/lib/theme';
import { socket } from '@/lib/ws';

// Заставка — до первого кадра с данными (список из кэша или сети), а не пустой экран между ней
// и списком; дольше 3 с не держим — дальше пусть видно скелетон.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 200 });
const hideSplash = () => SplashScreen.hideAsync().catch(() => {});
setTimeout(hideSplash, 3000);
loadEmojiFont();

// Ошибка в экране — «Что-то пошло не так · Повторить», а не падение всего приложения: вкладки и
// навигация остаются (screenErrorBoundary наследуют и вложенные раскладки, например вкладки).
export const unstable_settings = { screenErrorBoundary: ScreenError };
// ошибка в самом корне (провайдеры, навигатор) — тот же экран вместо белого
export const ErrorBoundary = ScreenError;

function Root() {
  const { user, ready, sessionServer } = useAuth();
  const c = useColors();
  const dark = useIsDark();
  const { theme, ready: settingsReady, lite } = useSettings();
  const still = useLowMotion();

  // Системные клавиатура, алерты и пикеры — в теме приложения, а не телефона.
  useEffect(() => {
    // ?. — в react-native-web у Appearance нет setColorScheme
    if (settingsReady) Appearance.setColorScheme?.(theme === 'system' ? 'unspecified' : theme);
  }, [theme, settingsReady]);

  // Сессия есть → сокет, синхронизация списка, пуши. Нет → всё гасим.
  useEffect(() => {
    if (!user || !ready) {
      socket.stop();
      resetChats();
      resetOutbox();
      return;
    }
    socket.stop(); // смена сервера при том же id — сокет и список с нового адреса
    socket.start(user.id);
    const unsub = initChatsSync(user.id);
    hydrateChats(); // прошлый список с диска — сразу, сеть догонит
    loadChats();
    loadLines();
    loadNotices();
    loadOutbox(); // неотправленное без сети в прошлый раз — уйдёт само
    registerPush();
    warmUp(); // в фоне: данные и вкладки, куда скорее всего пойдут, — чтобы открывались сразу
    return () => {
      unsub();
    };
  }, [user?.id, sessionServer, ready]);

  const listReady = useChatsSelector((s) => s.loaded || s.chats.length > 0 || !!s.error);
  const emojiReady = useEmojiFontReady();
  const firstFrameReady = ready && emojiReady && (!user || listReady);
  useEffect(() => {
    if (firstFrameReady) hideSplash();
  }, [firstFrameReady]);

  // Непрочитанные — на иконке приложения (iOS; на Android — если лаунчер умеет счётчики).
  const unread = useChatsSelector((s) => s.chats.reduce((n, ch) => n + (ch.is_muted ? 0 : ch.unread_count), 0));
  useEffect(() => {
    Notifications.setBadgeCountAsync(user ? unread : 0).catch(() => {});
  }, [unread, user]);

  useEffect(() => setMonitoringUser(user?.id ?? null), [user?.id]);
  useMonitorNavigation(); // время открытия экранов — в Sentry (если задан DSN)
  // ссылки-приглашения и ссылки на чат с сайта, открытые на телефоне, — внутри приложения
  useIncomingLinks();

  // Нажатие на уведомление — открыть чат или звонок (и при холодном старте тоже).
  useEffect(() => {
    // в браузере getLastNotificationResponse не реализован и бросает исключение
    if (!user || Platform.OS === 'web') return;
    const open = async (r: Notifications.NotificationResponse | null) => {
      // «Ответить» / «Прочитано» прямо из уведомления — чат не открываем
      if (r && user && (await handleNotificationAction(r, user.id))) {
        Notifications.clearLastNotificationResponse();
        return;
      }
      const callId = callIdFromNotification(r);
      const id = chatIdFromNotification(r);
      const type = r?.notification.request.content.data?.type;
      if (callId) openCallFromPush(callId); // ещё звонят — экран входящего, иначе история звонков
      // «Пропущенный звонок» и «Конференция запланирована»: chat_id в них нет — на вкладку звонков
      else if (type === 'call_missed' || type === 'conference') go('/calls');
      else if (id) openChat(id);
      Notifications.clearLastNotificationResponse(); // иначе после перезахода откроется снова
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [user?.id]);

  // Без сессии экран входа остаётся на месте при смене сервера — иначе стёрлись бы почта и пароль.
  if (!emojiReady || (!ready && (user || !sessionServer))) return <Loading />;

  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      {/* «Упрощённая графика»: все анимации Reanimated (пружины, появления, линза вкладок) — сразу в
          конечное состояние; без неё — как в системе («Уменьшение движения») */}
      <ReducedMotionConfig mode={lite ? ReduceMotion.Always : ReduceMotion.System} />
      <RootStack screenOptions={stackOptions(c.bg, still)}>
        <RootStack.Protected guard={!!user}>
          <RootStack.Screen name="(tabs)" />
          <RootStack.Screen name="chat/[id]" />
          <RootStack.Screen name="user/[id]" />
          <RootStack.Screen name="group/[id]" />
          <RootStack.Screen name="new-group" options={MODAL} />
          <RootStack.Screen name="folders" />
          <RootStack.Screen name="profile" />
          <RootStack.Screen name="account" />
          <RootStack.Screen name="notifications" />
          <RootStack.Screen name="appearance" />
          <RootStack.Screen name="archive" />
          <RootStack.Screen name="lines" />
          <RootStack.Screen name="line" />
          <RootStack.Screen name="notices" />
          <RootStack.Screen name="office" />
          <RootStack.Screen name="checklist" options={MODAL} />
          <RootStack.Screen name="call" options={CALL} />
          <RootStack.Screen name="join" />
          <RootStack.Screen name="join-call" />
          <RootStack.Screen name="new-conference" options={MODAL} />
        </RootStack.Protected>
        <RootStack.Protected guard={!user}>
          <RootStack.Screen name="login" />
        </RootStack.Protected>
      </RootStack>
      {/* звонки: входящий поверх любого экрана; до AppLock — блокировка остаётся сверху */}
      <CallHost />
      {/* окна Alert.alert на Android — в стиле приложения */}
      <DialogHost />
      <AppLock active={!!user} />
    </>
  );
}

function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
      <SafeAreaProvider>
        <SettingsProvider>
          <AuthProvider>
            <Root />
          </AuthProvider>
        </SettingsProvider>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

export default withMonitoring(Layout);
