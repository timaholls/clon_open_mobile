import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { api } from './api';
import { onCallPush } from './calls';
import { getChat, patchChat } from './chats';
import { sendMessage, targetOfChat } from './messages';
import { getSettings } from './settings';
import { sysAvailable, sysVoipToken } from './syscall';

// Сервер шлёт через Firebase Admin по FCM-токену (messenger/push_utils.py): сообщения — канал
// chatcom_messages, звонки — chatcom_calls (data.type 'call', тег call_<id>; 'call_cancel' — снять).
// ponytail: только Android. На iOS getDevicePushTokenAsync даёт APNs-токен, а сервер умеет
// только FCM — нужен @react-native-firebase/messaging (FCM-токен на iOS) + APNs-ключ в Firebase.
// В Expo Go на Android пуши не работают (с SDK 53) — только в сборке EAS.
// Звонок системным экраном (syscall.ts): Android — тот же FCM-токен, но сервер шлёт входящий data-only
// пушем messageType 'incomingCall', его разбирает expo-callkit-telecom нативно (call_ui: 'system' при
// регистрации — «этому приложению так можно»); iOS — отдельный VoIP-токен PushKit (voip/register).

let token: string | null = null;
let voipToken: string | null = null;
let viewingChatId: number | null = null;
export const setViewingChat = (id: number | null) => (viewingChatId = id);
/** Как clearChatsViewing: чужую отметку (чат, открытый поверх) не трогаем — иначе в нём шли пуши. */
export const clearViewingChat = (id: number) => {
  if (viewingChatId === id) viewingChatId = null;
};

// В браузере пушей нет: обработчик и категории expo-notifications там не поддерживает.
const web = Platform.OS === 'web';

if (!web) Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const data = n.request.content.data ?? {};
    if (data.type === 'call' || data.type === 'call_cancel') {
      // приложение открыто: у звонка свой экран (сокет или запрос в onCallPush), баннер не нужен
      onCallPush(String(data.call_id), data.type === 'call_cancel');
      if (data.type === 'call_cancel') dismissCallNotifications(String(data.call_id));
      return { shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false };
    }
    const chatId = Number(data.chat_id);
    const show = !chatId || chatId !== viewingChatId;
    return { shouldPlaySound: show && getSettings().sound, shouldSetBadge: false, shouldShowBanner: show, shouldShowList: show };
  },
});

// Действия прямо в уведомлении (категория 'message' — сервер кладёт её в data.category).
// ponytail: работает для уведомлений, которые показывает само приложение, и на iOS. Android
// рисует FCM-уведомление с блоком notification сам, без категорий — там кнопок не будет,
// пока сервер не начнёт слать data-only сообщения.
const CATEGORY = 'message';
const REPLY = 'reply';
const READ = 'read';

async function registerCategory() {
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    {
      identifier: REPLY,
      buttonTitle: 'Ответить',
      textInput: { submitButtonTitle: 'Отправить', placeholder: 'Сообщение…' },
      options: { opensAppToForeground: false },
    },
    { identifier: READ, buttonTitle: 'Прочитано', options: { opensAppToForeground: false } },
  ]);
}

export async function registerPush() {
  if (web) return;
  registerCategory().catch(() => {});
  sysVoipToken((t) => {
    voipToken = t;
    api('/messenger/api/voip/register/', { json: { token: t, device_name: Device.modelName || 'iPhone' } }).catch(() => {});
  });
  if (Platform.OS !== 'android' || !Device.isDevice) return;
  try {
    await Notifications.setNotificationChannelAsync('chatcom_messages', {
      name: 'Сообщения',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
    });
    // звонки — отдельным каналом поверх всего: свой звук (assets/sounds, app.json → sounds) и долгая
    // вибрация. Настройки канала Android фиксирует при создании — менять только с новым id.
    await Notifications.setNotificationChannelAsync('chatcom_calls', {
      name: 'Звонки',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'ringtone.wav',
      vibrationPattern: [0, 1000, 1000, 1000, 1000, 1000],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      audioAttributes: { usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE },
    }).catch(() => {}); // без звука в сборке (Expo Go) — пусть хоть сообщения работают
    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== 'granted') return;
    const t = await Notifications.getDevicePushTokenAsync();
    token = String(t.data);
    await api('/messenger/api/fcm/register/', {
      json: { token, device_name: Device.modelName || 'Android', call_ui: sysAvailable ? 'system' : '' },
    });
  } catch {
    // Expo Go / нет google-services.json — приложение работает без пушей.
  }
}

export async function unregisterPush() {
  if (voipToken) await api('/messenger/api/voip/unregister/', { json: { token: voipToken } }).catch(() => {});
  voipToken = null;
  if (!token) return;
  await api('/messenger/api/fcm/unregister/', { json: { token } }).catch(() => {});
  token = null;
}

/** id звонка из нажатого уведомления о звонке. */
export const callIdFromNotification = (r: Notifications.NotificationResponse | null) => {
  const d = r?.notification.request.content.data;
  return d?.type === 'call' && d.call_id ? String(d.call_id) : null;
};

/**
 * Убрать из шторки «Входящий звонок» (все или одного звонка): звонок взяли на другом устройстве
 * или приложение открыли — дальше звонит его собственный экран. «Пропущенный» и «Конференция
 * запланирована» оставляем: они приходят с тем же тегом call_<id>, но это не звонилка.
 */
export async function dismissCallNotifications(callId?: string) {
  if (web) return;
  try {
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      const { identifier, content } = n.request;
      const id = content.data?.call_id ? String(content.data.call_id) : '';
      const type = content.data?.type;
      // у FCM-уведомления, которое нарисовала система, data в шторке бывает пустой — тогда по тегу
      // и заголовку
      const ringing = type
        ? type === 'call'
        : identifier.startsWith('call_') && content.title !== 'Пропущенный звонок' && content.title !== 'Конференция запланирована';
      if (!ringing) continue;
      if (callId && id !== callId && identifier !== `call_${callId}`) continue;
      Notifications.dismissNotificationAsync(identifier).catch(() => {});
    }
  } catch {}
}

// Старый формат (сервер без call_ui): в фоне call_cancel не обрабатывается — пуш «звонят» висит,
// пока приложение не откроют; поэтому чистим при каждом возврате в приложение. Системный звонок
// снимает сам модуль по пушу callEnded.
if (!web) AppState.addEventListener('change', (s) => s === 'active' && dismissCallNotifications());

/** chat_id из нажатого уведомления (data — строки). */
export const chatIdFromNotification = (r: Notifications.NotificationResponse | null) => {
  const id = Number(r?.notification.request.content.data?.chat_id);
  return id || null;
};

/**
 * Кнопки «Ответить» / «Прочитано» из уведомления. true — действие обработано (чат не открывать),
 * false — обычное нажатие, пусть вызывающий откроет чат. myId нужен для «Избранного» (чат с собой).
 */
export async function handleNotificationAction(r: Notifications.NotificationResponse, myId: number): Promise<boolean> {
  if (r.actionIdentifier !== REPLY && r.actionIdentifier !== READ) return false;
  const chatId = chatIdFromNotification(r);
  if (!chatId) return true;
  Notifications.dismissNotificationAsync(r.notification.request.identifier).catch(() => {});
  try {
    if (r.actionIdentifier === READ) {
      await api(`/messenger/api/mark-messages-read/${chatId}/`, { method: 'POST' });
      patchChat(chatId, { unread_count: 0 });
      return true;
    }
    const text = r.userText?.trim();
    if (!text) return true;
    // личный чат адресуется собеседником — берём из списка чатов, иначе спрашиваем сервер
    const chat = getChat(chatId) ?? (await api(`/messenger/api/chat-data-by-id/${chatId}/`, { query: { per_page: 1 } })).chat;
    await sendMessage(targetOfChat(chat, myId), { content: text });
    // ответили — значит прочитали (как на сайте)
    await api(`/messenger/api/mark-messages-read/${chatId}/`, { method: 'POST' }).catch(() => {});
    patchChat(chatId, { unread_count: 0 });
  } catch (e: any) {
    // молча потерять ответ хуже всего — показываем локальное уведомление
    Notifications.scheduleNotificationAsync({
      content: { title: 'Не отправлено', body: e?.message || 'Ответ не ушёл — откройте чат', data: { chat_id: chatId } },
      trigger: null,
    }).catch(() => {});
  }
  return true;
}
