import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, api, sessionIdFrom, setOnAuthLost, signHeaders } from './api';
import { clearCache, setCacheScope } from './cache';
import { getServer, useSettings } from './settings';
import * as storage from './storage';

export type Me = { id: number; username: string; email: string; full_name?: string; avatar_url?: string };

// Сессия своя у каждого домена (кука host-only) — храним по серверу.
const key = (server: string) => `chatcom.auth.${server.replace(/\W/g, '_')}`;
type Stored = { user: Me; sessionId: string | null };

let sessionId: string | null = null;
export const getSessionId = () => sessionId;

export type CaptchaChallenge = { captcha_id: string; captcha_image: string };

type Ctx = {
  user: Me | null;
  ready: boolean;
  sessionServer: string | null;
  login: (p: { email: string; password: string; captcha: string; captcha_id: string }) => Promise<void>;
  logout: () => Promise<void>;
  setUser: (u: Me) => void;
};

const AuthContext = createContext<Ctx>(null as any);

/** Ошибка входа: сервер обычно присылает свежую капчу — её нужно показать вместо старой. */
export class LoginError extends Error {
  constructor(message: string, public captcha?: CaptchaChallenge) {
    super(message);
  }
}

// api_login отвечает по-английски; незнакомый текст показываем как есть
const LOGIN_ERRORS: Record<string, string> = {
  'Invalid email or password': 'Неверная почта или пароль',
  'Incorrect CAPTCHA. Please try again.': 'Неверный код с картинки',
  'CAPTCHA is required': 'Введите код с картинки',
  'Email and password are required': 'Введите почту и пароль',
  'Access denied': 'Доступ запрещён',
};

// fetch Expo без таймаута (как в api.ts): на подвисшем сервере «Войти» крутилось вечно
async function fetchWithTimeout(url: string, init: RequestInit, ms: number) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch {
    throw new LoginError(ctrl.signal.aborted ? 'Сервер не ответил. Проверьте соединение' : 'Нет соединения с сервером');
  } finally {
    clearTimeout(timer);
  }
}

/** Отписка от пушей и выход на сервере. Вне компонента: import() React Compiler не компилирует,
 *  а push импортируем лениво (он сам зависит от auth). */
async function logoutOnServer(server: string) {
  const { unregisterPush } = await import('./push');
  await unregisterPush(); // до /logout/: отписка требует живой сессии
  // POST /logout/ отвечает редиректом на HTML-страницу — результат не важен.
  await fetchWithTimeout(`${server}/logout/`, { method: 'POST', headers: signHeaders('POST', '/logout/'), credentials: 'include' }, 15_000);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { server, ready: settingsReady } = useSettings();
  const [user, setUserState] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  // сервер, для которого загружена текущая сессия (меняется вместе с user, а не раньше него)
  const [sessionServer, setSessionServer] = useState<string | null>(null);

  const persist = (u: Me | null) =>
    u
      ? storage.setItem(key(getServer()), JSON.stringify({ user: u, sessionId } satisfies Stored))
      : storage.deleteItem(key(getServer()));

  // Смена сервера = другая сессия: подхватываем сохранённую для него или просим войти.
  useEffect(() => {
    if (!settingsReady) return;
    setReady(false);
    storage.getItem(key(server))
      .then((raw) => {
        const s: Stored | null = raw ? JSON.parse(raw) : null;
        sessionId = s?.sessionId ?? null;
        // скоуп кэша — синхронно, до рендера экранов: их эффекты читают кэш раньше эффектов корня
        setCacheScope(server, s?.user?.id);
        setUserState(s?.user ?? null);
        setSessionServer(server);
      })
      .catch(() => {
        setCacheScope(null);
        setUserState(null);
        setSessionServer(server);
      })
      .finally(() => setReady(true));
  }, [server, settingsReady]);

  const dropSession = useCallback(() => {
    sessionId = null;
    setCacheScope(null);
    setUserState(null);
    persist(null).catch(() => {});
  }, []);

  useEffect(() => setOnAuthLost(dropSession), [dropSession]);

  const login: Ctx['login'] = async (p) => {
    const path = '/api/login/';
    const res = await fetchWithTimeout(
      `${getServer()}${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...signHeaders('POST', path) },
        body: JSON.stringify(p),
        credentials: 'include',
      },
      30_000,
    );
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.user) {
      const captcha = data?.captcha_id ? { captcha_id: data.captcha_id, captcha_image: data.captcha_image } : undefined;
      throw new LoginError(LOGIN_ERRORS[data?.error] || data?.error || `Ошибка входа (${res.status})`, captcha);
    }
    // Set-Cookie в ответе обычно не виден JS — сервер отдаёт ключ сессии подписанному клиенту в теле.
    sessionId = data.session_key || sessionIdFrom(res);
    const me: Me = data.user;
    try {
      const profile = await api('/api/profile/');
      Object.assign(me, { full_name: profile.full_name, avatar_url: profile.avatar_url });
    } catch {}
    setCacheScope(getServer(), me.id);
    setUserState(me);
    await persist(me);
  };

  const logout = async () => {
    // Сеть — в фоне: раньше выход ждал её, и на подвисшем сервере «Выйти» не делало ничего.
    // Кука сессии живёт в хранилище fetch, поэтому запросы уходят и после dropSession.
    logoutOnServer(getServer()).catch(() => {});
    clearCache(); // пока скоуп ещё этого пользователя; при потере сессии (onAuthLost) кэш не трогаем
    dropSession();
  };

  const setUser = (u: Me) => {
    setUserState(u);
    persist(u).catch(() => {});
  };

  return <AuthContext.Provider value={{ user, ready, sessionServer, login, logout, setUser }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export async function fetchCaptcha(): Promise<CaptchaChallenge> {
  return api('/api/captcha/', { public: true });
}

export { ApiError };
