import { sha256 } from 'js-sha256';
import { getServer } from './settings';

// HMAC-подпись = замена CSRF для мобильного клиента (chatgpt_app/mobile_client_auth.py).
// Секрет попадает в сборку и извлекаем — это принятое решение, см. knowledge/Decisions.md бэкенда.
const CLIENT_ID = process.env.EXPO_PUBLIC_MOBILE_CLIENT_ID || 'chatcom-android';
const SECRET = process.env.EXPO_PUBLIC_MOBILE_API_SECRET || '';

export function signHeaders(method: string, path: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  return {
    'X-ChatCom-Client': CLIENT_ID,
    'X-ChatCom-Timestamp': ts,
    'X-ChatCom-Signature': sha256.hmac(SECRET, `${CLIENT_ID}:${ts}:${method.toUpperCase()}:${path}`),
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

type Options = {
  method?: 'GET' | 'POST';
  json?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** для /api/login/: 401 там — неверный пароль, а не потерянная сессия */
  public?: boolean;
};

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const method = opts.method ?? (opts.json !== undefined || opts.form ? 'POST' : 'GET');
  const qs = Object.entries(opts.query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

  const headers: Record<string, string> = { Accept: 'application/json', ...signHeaders(method, path) };
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form as any; // boundary проставит сам fetch
  }

  const res = await fetch(`${getServer()}${path}${qs ? `?${qs}` : ''}`, {
    method,
    headers,
    body,
    credentials: 'include',
  });

  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!opts.public && (res.url.includes('/login/') || (res.ok && !isJson))) {
    onAuthLost();
    throw new AuthError('Сессия истекла');
  }
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new ApiError(data?.error || `Ошибка сервера (${res.status})`, res.status, data);
  }
  return data as T;
}

/** S3 отдаёт абсолютные URL, без S3 — относительные /media/...; file:// — локальный файл до отправки. */
export const absUrl = (url?: string | null) =>
  !url ? '' : /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `${getServer()}${url}`;

/** Достаём sessionid из ответа логина — нужен в заголовке WebSocket. */
export function sessionIdFrom(res: Response): string | null {
  const raw = res.headers.get('set-cookie') || '';
  return /sessionid=([^;,\s]+)/.exec(raw)?.[1] ?? null;
}
