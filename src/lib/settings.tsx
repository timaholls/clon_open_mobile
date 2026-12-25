import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import * as storage from './storage';

// Оба адреса — один и тот же Django. Резерв по умолчанию (решение заказчика).
// EXPO_PUBLIC_DEV_SERVER — локальный тестовый бэкенд (проверка в браузере): он первый и по умолчанию.
const DEV_SERVER = process.env.EXPO_PUBLIC_DEV_SERVER;
// «Демо» — отдельный Django с фейковыми данными (clon_openAI/deploy/demo) для модерации в RuStore.
// Логин/пароль не секрет: на демо-сервере нет настоящих данных; пароль = DEMO_PASSWORD его .env.
export const SERVERS: readonly { url: string; label: string; demo?: { email: string; password: string } }[] = [
  ...(DEV_SERVER ? [{ url: DEV_SERVER, label: 'Тестовый' }] : []),
  { url: 'https://reserve.bytegate.ru', label: 'Резервный' },
  { url: 'https://bytegate.ru', label: 'Основной' },
  { url: 'https://demo.bytegate.ru', label: 'Демо', demo: { email: 'test@chatcom.local', password: 'Demo-55cf17b7' } },
];

export type ThemeMode = 'system' | 'dark' | 'light';
/** порядок списка чатов (user-chats?sort=); закреплённые всегда первыми */

export const THEMES: { key: ThemeMode; label: string }[] = [
  { key: 'dark', label: 'Тёмное' },
  { key: 'light', label: 'Светлое' },
  { key: 'system', label: 'Как в системе' },
];

/** Шаги размера текста сообщений (множитель к 16 px пузыря). */
export const FONT_SCALES = [0.85, 0.92, 1, 1.08, 1.16, 1.24, 1.3] as const;

type Settings = {
  server: string;
  theme: ThemeMode;
  sound: boolean;
  vibration: boolean;
  /** вход по Face ID / отпечатку при открытии и возврате в приложение; и скрывать экран в переключателе */
  lock: boolean;
  /** хранить снимок переписки и списков на устройстве (кэш на диске); выкл — только в памяти */
  diskCache: boolean;
  /** скорость голосовых: 1 / 1.5 / 2 */
  voiceRate: number;
  /** фон чатов: 'none', id пресета из ChatWallpaper или 'custom' (фото из галереи) */
  wallpaper: string;
  /** своё фото: файл в каталоге документов (в браузере — data:-адрес, файлов там нет) */
  wallpaperUri: string;
  /** множитель размера текста в пузырях, один из FONT_SCALES */
  messageFontScale: number;
  /** упрощённая графика для слабых телефонов: без анимаций, размытия и переходов между экранами */
  lite: boolean;
};

const DEFAULTS: Settings = { server: SERVERS[0].url, theme: 'dark', sound: true, vibration: true, lock: false, diskCache: true, voiceRate: 1, wallpaper: 'none', wallpaperUri: '', messageFontScale: 1, lite: false };
const KEY = 'chatcom.settings';

// Модульная копия — чтобы api.ts (не React) знал текущий сервер.
let current: Settings = DEFAULTS;
export const getServer = () => current.server;
export const getSettings = () => current;

type Ctx = Settings & { ready: boolean; update: (patch: Partial<Settings>) => void };
const SettingsContext = createContext<Ctx>({ ...DEFAULTS, ready: false, update: () => {} });

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Settings>(DEFAULTS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    storage.getItem(KEY)
      .then((raw) => {
        if (raw) {
          current = { ...DEFAULTS, ...JSON.parse(raw) };
          setState(current);
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const update = (patch: Partial<Settings>) => {
    current = { ...current, ...patch };
    setState(current);
    storage.setItem(KEY, JSON.stringify(current)).catch(() => {});
  };

  return <SettingsContext.Provider value={{ ...state, ready, update }}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);

/** Множитель для fontSize/lineHeight текста сообщений. */
export const useMessageFontScale = () => useContext(SettingsContext).messageFontScale;
