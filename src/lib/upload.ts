import { Platform } from 'react-native';
import { ApiError, failed, signHeaders } from './api';
import { getSessionId } from './auth';
import type { Target } from './messages';
import { sendMessage } from './messages';
import { getServer } from './settings';
import type { Message } from './types';

export class UploadCancelled extends Error {}

type File = { uri: string; name: string; mimeType: string };

/**
 * Отправка файла с прогрессом и отменой. Через XMLHttpRequest: у fetch нет прогресса загрузки,
 * а RN-шный XHR ещё и читает файл с диска потоком (fetch Expo держит его целиком в памяти).
 * XHR ходит в сеть мимо хранилища кук fetch — сессию кладём заголовком X-ChatCom-Session. Если сервер всё же
 * не узнал сессию (редирект на вход) — тихо повторяем обычным запросом, без процентов.
 */
export function uploadMessage(
  t: Target,
  o: { content: string; replyTo: number | null; file: File; albumId?: string },
  onProgress: (fraction: number) => void,
): { promise: Promise<Message>; abort: () => void } {
  // В браузере FormData не понимает RN-часть {uri} — обычный запрос (без процентов и отмены).
  if (Platform.OS === 'web') return { promise: sendMessage(t, o), abort: () => {} };
  const xhr = new XMLHttpRequest();
  const path = '/messenger/api/send-message/';
  // размер — настоящий размер запроса из прогресса (фото к этому моменту уже пережато); sent — сколько успело уйти
  const file: { type: string; size?: number; sent?: number } = { type: o.file.mimeType };
  const info = { method: 'POST', path, file };
  const promise = new Promise<Message>((resolve, reject) => {
    const form = new FormData();
    if (t.isGroup) form.append('chat_id', String(t.chatId));
    else form.append('receiver_id', String(t.receiverId));
    if (o.content) form.append('content', o.content);
    if (o.replyTo) form.append('reply_to_message_id', String(o.replyTo));
    if (o.albumId) form.append('album_id', o.albumId);
    form.append('attachment', { uri: o.file.uri, name: o.file.name, type: o.file.mimeType } as any);

    xhr.open('POST', `${getServer()}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 600_000;
    const h = { Accept: 'application/json', ...signHeaders('POST', path) } as Record<string, string>;
    const sid = getSessionId();
    // Cookie нативный стек XHR подменяет своей кукой — сервер берёт сессию из X-ChatCom-Session
    // (как у сокета); Cookie оставлен для сервера, где этого ещё нет
    if (sid) {
      h['X-ChatCom-Session'] = sid;
      h.Cookie = `sessionid=${sid}`;
    }
    Object.entries(h).forEach(([k, v]) => xhr.setRequestHeader(k, v));

    let last = 0;
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || !e.total) return;
      file.size = e.total;
      file.sent = e.loaded;
      const f = e.loaded / e.total;
      if (f - last >= 0.02 || f === 1) {
        last = f;
        onProgress(f);
      }
    };
    xhr.onload = () => {
      const json = (() => {
        try {
          return JSON.parse(xhr.responseText);
        } catch {
          return null;
        }
      })();
      if ((xhr.responseURL || '').includes('/login/') || (xhr.status === 200 && !json)) {
        // сессию не узнали — повтор обычным путём (fetch знает куку)
        sendMessage(t, o).then(resolve, reject);
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && json?.message) resolve(json.message);
      else
        reject(
          failed(new ApiError(json?.error || `Ошибка сервера (${xhr.status})`, xhr.status, json), {
            ...info,
            // не JSON (nginx: 413 «слишком большой», 502…) — начало ответа, по нему видна причина
            detail: json ? undefined : (xhr.responseText || '').slice(0, 300),
          }),
        );
    };
    // у загрузки и обрыв — в отчёт: файл мог не пройти из-за размера/таймаута прокси, а не из-за сети
    xhr.onerror = () => reject(failed(new ApiError('Нет соединения с сервером', 0), info));
    xhr.ontimeout = () => reject(failed(new ApiError('Сервер не ответил. Проверьте соединение', 0), info));
    xhr.onabort = () => reject(new UploadCancelled('Отменено'));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
