import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

// Оба адреса — один и тот же Django. Резерв по умолчанию (решение заказчика).
export const SERVERS = [
  { url: 'https://reserve.bytegate.ru', label: 'Резервный' },
  { url: 'https://bytegate.ru', label: 'Основной' },
] as const;

export type ThemeMode = 'system' | 'dark' | 'light';

type Settings = {
  server: string;
  theme: ThemeMode;
  sound: boolean;
  vibration: boolean;
};

const DEFAULTS: Settings = { server: SERVERS[0].url, theme: 'dark', sound: true, vibration: true };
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
    SecureStore.getItemAsync(KEY)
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
    SecureStore.setItemAsync(KEY, JSON.stringify(current)).catch(() => {});
  };

  return <SettingsContext.Provider value={{ ...state, ready, update }}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
