import * as Linking from 'expo-linking';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { openChat } from './nav';
import { getServer } from './settings';

// Ссылки сайта, которые открываем внутри приложения, а не в браузере:
//   https://(reserve.)bytegate.ru/messenger/join-group/?t=<token> — приглашение в группу
//   https://(reserve.)bytegate.ru/messenger/?chat_id=N            — чат
//   https://(reserve.)bytegate.ru/messenger/calls/<uuid>/          — звонок (конференция)
//   chatcom://join?t=<token>, chatcom://chat/N, chatcom://call/<uuid> — то же по схеме приложения

export type InternalLink = { kind: 'join'; token: string } | { kind: 'chat'; chatId: number } | { kind: 'call'; callId: string };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuidIn = (path: string, re: RegExp) => re.exec(path)?.[1]?.toLowerCase() ?? '';

const HOSTS = ['bytegate.ru', 'reserve.bytegate.ru'];
const hostOf = (url: string) => /^[a-z]+:\/\/([^/:?#]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';

// Регулярками, а не через URL: разбор query у URL в RN исторически неполный, а формат тут фиксированный.
const param = (query: string, key: string) => {
  const v = new RegExp(`(?:^|&)${key}=([^&]*)`).exec(query)?.[1];
  if (!v) return '';
  try {
    return decodeURIComponent(v);
  } catch {
    return '';
  }
};

export function parseInternalLink(url: string): InternalLink | null {
  const m = /^(https?|chatcom):\/\/([^/?#]*)([^?#]*)\??([^#]*)/i.exec(url.trim());
  if (!m) return null;
  const [, scheme, rawHost, path, query] = m;
  if (scheme.toLowerCase() === 'chatcom') {
    const host = rawHost.toLowerCase();
    if (host === 'join') {
      const token = param(query, 't');
      return token ? { kind: 'join', token } : null;
    }
    if (host === 'call') {
      const callId = uuidIn(path, new RegExp(`^/(${UUID})/?$`, 'i'));
      return callId ? { kind: 'call', callId } : null;
    }
    const id = host === 'chat' ? Number(/^\/(\d+)\/?$/.exec(path)?.[1]) : 0;
    return id ? { kind: 'chat', chatId: id } : null;
  }
  const host = rawHost.toLowerCase().replace(/:\d+$/, '');
  // свой сервер из настроек — тоже «наш» (на случай другого адреса)
  if (!HOSTS.includes(host) && host !== hostOf(getServer())) return null;
  if (/^\/messenger\/join-group\/?$/.test(path)) {
    const token = param(query, 't');
    return token ? { kind: 'join', token } : null;
  }
  const callId = uuidIn(path, new RegExp(`^/messenger/calls/(${UUID})/?$`, 'i'));
  if (callId) return { kind: 'call', callId };
  if (/^\/messenger\/?$/.test(path)) {
    const id = Number(param(query, 'chat_id'));
    return id > 0 ? { kind: 'chat', chatId: id } : null;
  }
  return null;
}

/** Открыть ссылку внутри приложения. false — ссылка не наша, пусть её откроет браузер. */
export function openInternalLink(url: string): boolean {
  const l = parseInternalLink(url);
  if (!l) return false;
  if (l.kind === 'chat') openChat(l.chatId);
  // строкой: новые экраны появятся в типах роутов только после следующего `expo start` (typedRoutes)
  else router.navigate((l.kind === 'call' ? `/join-call?id=${l.callId}` : `/join?t=${encodeURIComponent(l.token)}`) as Href);
  return true;
}

/**
 * Входящие https-ссылки сайта (холодный старт и уже открытое приложение) — открыть внутри.
 * Смонтировать один раз в корневом layout, когда пользователь вошёл: `useIncomingLinks()`.
 * Схему chatcom:// не трогаем: chatcom://chat/N и chatcom://join?t=… expo-router сам
 * разводит по файлам chat/[id] и join, chatcom://call/<id> — +native-intent; второй переход
 * задвоил бы экран.
 * Чтобы https-ссылки вообще приходили в приложение, нужны intentFilters (Android) /
 * associatedDomains (iOS) в app.json.
 */
export function useIncomingLinks() {
  useEffect(() => {
    const handle = (url: string | null) => {
      if (url && /^https?:/i.test(url)) openInternalLink(url);
    };
    Linking.getInitialURL().then(handle).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
  }, []);
}
