import { Directory, File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useStableCallback } from './hooks';
import { getSettings } from './settings';

// Память → диск → сеть. Скоуп = сервер + пользователь: чужие данные не читаются никогда.
let scope = '';
const mem = new Map<string, unknown>();
// undefined — запись отложена до persist() или ухода в фон (снимок открытого чата)
const dirty = new Map<string, ReturnType<typeof setTimeout> | undefined>();

/** Сколько последних сообщений чата держать в снимке msg_<id> (офлайн-чтение). */
export const MSG_CACHE_LIMIT = 300;
// Всё открытое доступно без сети, но не без края: столько файлов каждого семейства, лишние —
// давно не открытые. Остальные ключи (chats, contacts, folders, stickers, outbox…) — по одному файлу.
const LIMITS: [prefix: string, max: number][] = [
  ['msg_', 100],
  ['user_', 200],
  ['group_', 100],
  ['members_', 100],
  ['att_', 150],
  ['folder_', 50],
];

/** Какие файлы семейства удалить: старше max-го по времени записи. */
export function pickEvictions<F extends { name: string; lastModified: number | null }>(files: F[], prefix: string, max: number): F[] {
  return files
    .filter((f) => f.name.startsWith(prefix))
    .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
    .slice(max);
}

// В браузере expo-file-system нет (заглушки с предупреждениями) — кэш только в памяти.
const noDisk = () => Platform.OS === 'web' || !getSettings().diskCache;
const dir = () => new Directory(Paths.cache, 'swr', scope);
function wipeDisk() {
  if (!scope || Platform.OS === 'web') return;
  try {
    const d = dir();
    if (d.exists) d.delete();
  } catch {}
}
const fileOf = (key: string) => new File(dir(), `${key.replace(/[^\w-]/g, '_')}.json`);

/** Зовёт auth, как только известна сессия (null — вышли). Отложенные записи уходят ещё в старый скоуп. */
export function setCacheScope(server: string | null, userId?: number) {
  const next = server && userId ? `${server.replace(/\W/g, '_')}_${userId}` : '';
  if (next === scope) return;
  flush();
  scope = next;
  mem.clear();
}

function write(key: string) {
  dirty.delete(key);
  // «Хранить переписку на устройстве» выключено — только память
  if (!scope || !mem.has(key) || noDisk()) return;
  try {
    const d = dir();
    d.create({ intermediates: true, idempotent: true }); // write() сам папку не создаёт
    const f = fileOf(key);
    const added = !f.exists;
    f.write(JSON.stringify(mem.get(key)));
    // Чистим, только когда файлов стало больше, — не листаем каталог на каждую запись.
    // ponytail: «давность» — время записи, а не чтения: открытие экрана с сетью перезаписывает
    // его снимок, а открытое без сети не освежается. Точный LRU — отдельный индекс доступа.
    const limit = added ? LIMITS.find(([p]) => key.startsWith(p)) : undefined;
    if (limit) {
      const files = d.list().filter((x): x is File => x instanceof File);
      pickEvictions(files, ...limit).forEach((x) => x.delete());
    }
  } catch {}
}

export function flush() {
  [...dirty].forEach(([k, t]) => {
    clearTimeout(t);
    write(k);
  });
}
// приложение могут выгрузить из фона — дописываем отложенное сразу
AppState.addEventListener('change', (s) => {
  if (s !== 'active') flush();
});

export const getCached = <T>(key: string) => mem.get(key) as T | undefined;

/** Память — сразу; диск — не чаще раза в 1,5 с на ключ (write синхронный, на JS-потоке).
 *  'deferred' — диск только по persist() или при уходе приложения в фон: снимок открытого чата
 *  (до 300 сообщений) меняется с каждым событием, и запись посреди прокрутки дёргала бы ленту. */
export function setCached(key: string, value: unknown, disk: boolean | 'deferred' = true) {
  if (!scope) return;
  mem.set(key, value);
  if (!disk || dirty.has(key)) return;
  dirty.set(key, disk === 'deferred' ? undefined : later(key, 1500));
}

/**
 * Запись — после паузы и когда JS свободен: синхронная запись (JSON + файл) посреди анимации
 * перехода или прокрутки давала рывок. Ушли в фон раньше — flush() запишет сразу, а эта не повторит.
 */
function later(key: string, ms: number) {
  return setTimeout(() => {
    const run = () => dirty.has(key) && write(key);
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 });
    else run();
  }, ms);
}

/** Отложенную ('deferred') запись — на диск, когда экран уже закрыт и анимация перехода прошла. */
export function persist(key: string) {
  if (dirty.has(key) && dirty.get(key) === undefined) dirty.set(key, later(key, 2500));
}

export async function readCached<T>(key: string): Promise<T | undefined> {
  if (mem.has(key)) return mem.get(key) as T;
  const s = scope;
  if (!s || noDisk()) return undefined;
  try {
    const f = fileOf(key);
    if (!f.exists) return undefined;
    const v = JSON.parse(await f.text()) as T;
    if (s !== scope) return undefined; // пока читали, сменился пользователь или сервер
    if (!mem.has(key)) mem.set(key, v);
    return mem.get(key) as T;
  } catch {
    return undefined;
  }
}

/** Выход: удалить данные пользователя. scope = '' — чтобы запоздалый setCached не вернул их на диск. */
export function clearCache() {
  dirty.forEach(clearTimeout);
  dirty.clear();
  mem.clear();
  wipeDisk();
  scope = '';
}

/**
 * SWR-хук: данные из памяти — сразу (скелетона нет), с диска — если disk, из сети — всегда и молча.
 * data === undefined → скелетон, если нет error (тогда ErrorState с reload).
 * Состояние помечено ключом: ответ для старого ключа (смена папки) на экран не попадёт.
 */
/** Текущий скоуп: запрос запоминает его на старте и не пишет ответ, если за это время сменился пользователь. */
export const cacheScope = () => scope;

// disk — снимок на диске (офлайн-чтение); без него только память (поиск, живое состояние).
export function useCached<T>(key: string | null, fetcher: () => Promise<T>, disk = false) {
  const [s, setS] = useState(() => ({ key, data: key ? getCached<T>(key) : undefined, error: '' }));
  const cur = s.key === key ? s : { key, data: key ? getCached<T>(key) : undefined, error: '' };
  const fetchFresh = useStableCallback(fetcher);
  // актуальный ключ — чтобы поздний reload старого ключа не затёр состояние нового (и его ошибку)
  const keyNow = useRef(key);
  useEffect(() => {
    keyNow.current = key;
  });

  const load = useCallback(
    (live: () => boolean) => {
      if (!key) return Promise.resolve();
      const sc = scope;
      return fetchFresh().then(
        (data) => {
          if (sc !== scope) return; // ответ для прошлого пользователя/сервера — не к этому
          setCached(key, data, disk);
          if (live()) setS({ key, data, error: '' });
        },
        (e) => {
          if (sc === scope && live()) setS((p) => ({ key, data: p.key === key ? p.data : getCached<T>(key), error: e?.message || 'Нет соединения' }));
        },
      );
    },
    [key, disk, fetchFresh],
  );
  const reload = useCallback(() => load(() => keyNow.current === key), [load, key]);
  /** Локальная правка без запроса (удалили строку — убрать сразу, не дожидаясь ответа). */
  const mutate = useCallback(
    (fn: (d: T | undefined) => T | undefined) => {
      if (!key) return;
      const next = fn(getCached<T>(key));
      if (next === undefined) return;
      setCached(key, next, disk);
      setS({ key, data: next, error: '' });
    },
    [key, disk],
  );

  useEffect(() => {
    if (!key) return;
    let live = true;
    if (disk && getCached(key) === undefined)
      readCached<T>(key).then((v) => {
        if (live && v !== undefined) setS((p) => (p.key === key && p.data !== undefined ? p : { key, data: v, error: '' }));
      });
    load(() => live);
    return () => {
      live = false;
    };
  }, [key, disk, load]);

  return { data: cur.data, error: cur.data === undefined ? cur.error : '', reload, mutate };
}

/** Выключили хранение на устройстве — стираем то, что уже лежит на диске (память остаётся). */
export function dropDiskCache() {
  dirty.forEach(clearTimeout);
  dirty.clear();
  wipeDisk();
}
