import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Loading } from '@/components/ui';
import { AuthProvider, useAuth } from '@/lib/auth';
import { initChatsSync, loadChats, resetChats } from '@/lib/chats';
import { chatIdFromNotification, registerPush } from '@/lib/push';
import { SettingsProvider } from '@/lib/settings';
import { useColors, useIsDark } from '@/lib/theme';
import { socket } from '@/lib/ws';

function Root() {
  const { user, ready, sessionServer } = useAuth();
  const c = useColors();
  const dark = useIsDark();

  // Сессия есть → сокет, синхронизация списка, пуши. Нет → всё гасим.
  useEffect(() => {
    if (!user || !ready) {
      socket.stop();
      resetChats();
      return;
    }
    socket.stop(); // смена сервера при том же id — сокет и список с нового адреса
    socket.start(user.id);
    const unsub = initChatsSync(user.id);
    loadChats();
    registerPush();
    return () => {
      unsub();
    };
  }, [user?.id, sessionServer, ready]);

  // Нажатие на уведомление — открыть чат (и при холодном старте тоже).
  useEffect(() => {
    if (!user) return;
    const open = (r: Notifications.NotificationResponse | null) => {
      const id = chatIdFromNotification(r);
      if (id) router.push({ pathname: '/chat/[id]', params: { id: String(id) } });
      Notifications.clearLastNotificationResponse(); // иначе после перезахода откроется снова
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [user?.id]);

  if (!ready) return <Loading />;

  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: c.bg },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="user/[id]" />
          <Stack.Screen name="group/[id]" />
          <Stack.Screen name="new-group" options={{ presentation: 'modal' }} />
          <Stack.Screen name="folders" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="notifications" />
        </Stack.Protected>
        <Stack.Protected guard={!user}>
          <Stack.Screen name="login" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SettingsProvider>
          <AuthProvider>
            <Root />
          </AuthProvider>
        </SettingsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
