import { parseInternalLink } from '@/lib/links';

// Ссылки сайта, пришедшие в приложение системой (когда домен привяжут к приложению:
// associatedDomains / intentFilters), — сразу на нужный экран, а не на «не найдено».
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const link = parseInternalLink(path);
    if (link?.kind === 'join') return `/join?t=${encodeURIComponent(link.token)}`;
    if (link?.kind === 'chat') return `/chat/${link.chatId}`;
    if (link?.kind === 'call') return `/join-call?id=${link.callId}`;
  } catch {}
  return path;
}
