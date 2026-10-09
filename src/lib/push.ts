import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';
import { getSettings } from './settings';

// Сервер шлёт через Firebase Admin по FCM-токену (messenger/push_utils.py), канал chatcom_messages.
// ponytail: только Android. На iOS getDevicePushTokenAsync даёт APNs-токен, а сервер умеет
// только FCM — нужен @react-native-firebase/messaging (FCM-токен на iOS) + APNs-ключ в Firebase.
// В Expo Go на Android пуши не работают (с SDK 53) — только в сборке EAS.

let token: string | null = null;
let viewingChatId: number | null = null;
export const setViewingChat = (id: number | null) => (viewingChatId = id);

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const chatId = Number(n.request.content.data?.chat_id);
    const show = !chatId || chatId !== viewingChatId;
    return { shouldPlaySound: show && getSettings().sound, shouldSetBadge: false, shouldShowBanner: show, shouldShowList: show };
  },
});

export async function registerPush() {
  if (Platform.OS !== 'android' || !Device.isDevice) return;
  try {
    await Notifications.setNotificationChannelAsync('chatcom_messages', {
      name: 'Сообщения',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
    });
    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== 'granted') return;
    const t = await Notifications.getDevicePushTokenAsync();
    token = String(t.data);
    await api('/messenger/api/fcm/register/', { json: { token, device_name: Device.modelName || 'Android' } });
  } catch {
    // Expo Go / нет google-services.json — приложение работает без пушей.
  }
}

export async function unregisterPush() {
  if (!token) return;
  await api('/messenger/api/fcm/unregister/', { json: { token } }).catch(() => {});
  token = null;
}

/** chat_id из нажатого уведомления (data — строки). */
export const chatIdFromNotification = (r: Notifications.NotificationResponse | null) => {
  const id = Number(r?.notification.request.content.data?.chat_id);
  return id || null;
};
