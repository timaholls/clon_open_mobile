// GET с ETag: второй запрос шлёт If-None-Match, на 304 отдаём прошлый ответ (сервер: messenger/conditional_get.py)
import { api } from '../api';
import { setCacheScope } from '../cache';

const res = (status: number, body: unknown, etag?: string) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    url: 'https://srv/messenger/api/folders/',
    headers: { get: (h: string) => (h === 'content-type' ? 'application/json' : h === 'etag' ? (etag ?? null) : null) },
    json: async () => body,
  }) as unknown as Response;

it('304 — прошлые данные, без нового тела', async () => {
  setCacheScope('https://srv', 1);
  const sent: Record<string, string>[] = [];
  const fetchMock = jest.fn(async (_url: string, init: RequestInit) => {
    sent.push(init.headers as Record<string, string>);
    return sent.length === 1 ? res(200, { folders: [1] }, 'W/"abc"') : res(304, null);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  const first = await api('/messenger/api/folders/');
  const second = await api('/messenger/api/folders/');
  expect(sent[1]['If-None-Match']).toBe('W/"abc"');
  expect(second).toBe(first);
  // другой пользователь — без чужого ETag
  setCacheScope('https://srv', 2);
  await api('/messenger/api/folders/').catch(() => {});
  expect(sent[2]['If-None-Match']).toBeUndefined();
});
