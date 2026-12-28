import { File } from 'expo-file-system';
import { sha256 } from 'js-sha256';
import { Platform } from 'react-native';
import { cacheScope } from './cache';
import { getServer } from './settings';

// HMAC-подпись = замена CSRF для мобильного клиента (chatgpt_app/mobile_client_auth.py).
// Секрет попадает в сборку и извлекаем — это принятое решение, см. knowledge/Decisions.md бэкенда.
const CLIENT_ID = process.env.EXPO_PUBLIC_MOBILE_CLIENT_ID || 'chatcom-android';
const SECRET = process.env.EXPO_PUBLIC_MOBILE_API_SECRET || '';
// У локального тестового сервера свой секрет и своя переменная: в режиме разработки Expo
// подмешивает .env.local поверх переменных оболочки, и EXPO_PUBLIC_MOBILE_API_SECRET там всегда боевой.
const DEV_SERVER = process.env.EXPO_PUBLIC_DEV_SERVER;
const DEV_SECRET = process.env.EXPO_PUBLIC_DEV_SECRET;

export function signHeaders(method: string, path: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  const secret = DEV_SECRET && getServer() === DEV_SERVER ? DEV_SECRET : SECRET;
  return {
    'X-ChatCom-Client': CLIENT_ID,
    'X-ChatCom-Timestamp': ts,
    'X-ChatCom-Signature': sha256.hmac(secret, `${CLIENT_ID}:${ts}:${method.toUpperCase()}:${path}`),
  };
}

/** Сессия умерла: @login_required отвечает 302 на /login/, fetch молча идёт за ним. */
export class AuthError extends Error {}

export class ApiError extends Error {
  constructor(message: string, public status: number, public body?: any) {
    super(message);
  }
}

let onAuthLost: () => void = () => {};
export const setOnAuthLost = (fn: () => void) => (onAuthLost = fn);

/** Что известно о неудачном запросе — для отчёта (без query, тела запроса и имён файлов). */
export type ApiFailure = { method: string; path: string; status: number; message: string; detail?: string; file?: { type: string; size?: number; sent?: number } };
let onApiError: (e: ApiError, f: ApiFailure) => void = () => {};
/** Отчёт об ошибках запросов (lib/monitoring → Sentry); здесь без импорта Sentry — тесты его не тянут. */
export const setOnApiError = (fn: typeof onApiError) => (onApiError = fn);
/** Сообщить об ошибке и вернуть её — для `throw failed(...)`. */
export function failed(e: ApiError, f: Omit<ApiFailure, 'status' | 'message'>): ApiError {
  try {
    onApiError(e, { ...f, path: f.path.replace(/\?.*$/, ''), status: e.status, message: e.message });
  } catch {}
  return e;
}

type Options = {
  method?: 'GET' | 'POST';
  json?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** для /api/login/: 401 там — неверный пароль, а не потерянная сессия */
  public?: boolean;
};

// ETag прошлого ответа на GET (сервер: messenger/conditional_get.py): шлём If-None-Match, и если данные
// не менялись, сервер отвечает пустым 304 — отдаём то, что уже разобрали. Ключ — с сервером и пользователем:
// чужой ответ не подставится. Памяти — не больше ETAG_MAX ответов, старые вытесняются.
// ponytail: только память — после перезапуска первый запрос снова полный; диск, если это станет важно
const ETAG_MAX = 60;
const etags = new Map<string, { etag: string; data: unknown }>();

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const method = opts.method ?? (opts.json !== undefined || opts.form ? 'POST' : 'GET');
  const qs = Object.entries(opts.query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

  const headers: Record<string, string> = { Accept: 'application/json', ...signHeaders(method, path) };
  // скоуп кэша = сервер + пользователь: ответ другого входа не подставится
  const etagKey = method === 'GET' && cacheScope() ? `${cacheScope()}|${path}?${qs}` : '';
  const known = etagKey ? etags.get(etagKey) : undefined;
  if (known) headers['If-None-Match'] = known.etag;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form as any; // boundary проставит сам fetch
  }

  // fetch Expo без таймаута: подвисший запрос висел вечно, и экран молча показывал пустоту/скелетон.
  // Загрузке файлов — больше времени.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.form ? 180_000 : 30_000);
  let res: Response;
  try {
    res = await fetch(`${getServer()}${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers,
      body,
      credentials: 'include',
      signal: ctrl.signal,
    });
  } catch (e: any) {
    console.warn('[api]', method, path, e?.name === 'AbortError' ? 'timeout' : e?.message);
    // нет сети — не ошибка приложения: в отчёт не шлём (Sentry и так пишет запросы в «крошки»)
    throw new ApiError(ctrl.signal.aborted ? 'Сервер не ответил. Проверьте соединение' : 'Нет соединения с сервером', 0);
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 304 && known) {
    // свежее — в конец очереди вытеснения
    etags.delete(etagKey);
    etags.set(etagKey, known);
    return known.data as T;
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!opts.public && res.url.includes('/login/')) {
    onAuthLost();
    throw new AuthError('Сессия истекла');
  }
  // Прочий HTML вместо JSON — не потеря сессии: при техработах сервер всех уводит на
  // /technical-works/, и раньше это разлогинивало каждого и стирало сохранённую сессию.
  if (res.ok && !isJson) {
    // техработы — 503: очередь отправки (outbox) ждёт их окончания, а не выбрасывает сообщение
    if (res.url.includes('/technical-works/')) throw new ApiError('На сервере технические работы', 503);
    throw failed(new ApiError('Неожиданный ответ сервера', res.status), { method, path, detail: res.url.replace(/\?.*$/, '') });
  }
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    // не JSON (страница nginx: 413 «слишком большой», 502…) — начало текста, по нему видна причина
    const detail = isJson ? undefined : (await res.text().catch(() => '')).slice(0, 300);
    throw failed(new ApiError(data?.error || `Ошибка сервера (${res.status})`, res.status, data), { method, path, detail });
  }
  const etag = etagKey ? res.headers.get('etag') : null;
  if (etag && data !== null) {
    etags.delete(etagKey);
    etags.set(etagKey, { etag, data });
    if (etags.size > ETAG_MAX) etags.delete(etags.keys().next().value!);
  }
  return data as T;
}

/** Страница сайта текстом (просмотр документов). Сервер отдал не страницу, а файл — null. */
export async function fetchPage(path: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(`${getServer()}${path}`, { headers: { Accept: 'text/html', ...signHeaders('GET', path) }, credentials: 'include', signal: ctrl.signal }).catch(() => {
      throw new ApiError(ctrl.signal.aborted ? 'Сервер не ответил. Проверьте соединение' : 'Нет соединения с сервером', 0);
    });
    if (res.url.includes('/login/')) {
      onAuthLost();
      throw new AuthError('Сессия истекла');
    }
    if (res.url.includes('/technical-works/')) throw new ApiError('На сервере технические работы', 503);
    if (!(res.headers.get('content-type') || '').includes('text/html')) {
      ctrl.abort(); // файл целиком здесь не нужен
      return null;
    }
    const text = await res.text();
    if (!res.ok) throw failed(new ApiError(res.status === 404 && text.length < 200 ? text : `Ошибка сервера (${res.status})`, res.status), { method: 'GET', path });
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/** S3 отдаёт абсолютные URL, без S3 — относительные /media/...; file:// — локальный файл до отправки. */
export const absUrl = (url?: string | null) =>
  !url ? '' : /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `${getServer()}${url}`;

/** Достаём sessionid из ответа логина — нужен в заголовке WebSocket. */
export function sessionIdFrom(res: Response): string | null {
  const raw = res.headers.get('set-cookie') || '';
  return /sessionid=([^;,\s]+)/.exec(raw)?.[1] ?? null;
}

/**
 * Файл для FormData. В SDK 57 глобальный fetch — свой у Expo, и RN-объект {uri, name, type}
 * он не понимает («Unsupported FormDataPart implementation»): часть должна отдавать байты.
 * Имя задаём сами — сервер определяет тип вложения по расширению.
 */
export async function formFile(uri: string, name: string, type: string): Promise<any> {
  // В браузере пикеры отдают blob:/data: URI, а expo-file-system нет — берём байты через fetch.
  if (Platform.OS === 'web') return new globalThis.File([await (await fetch(uri)).blob()], name, { type });
  return { name, type, bytes: () => new File(uri).bytes() };
}
