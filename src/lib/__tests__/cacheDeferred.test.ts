// Снимок открытого чата ('deferred') на диск не пишется, пока экран не закрыли (persist) или
// приложение не ушло в фон (flush), — запись посреди прокрутки дёргала бы ленту.
import { flush, persist, setCacheScope, setCached } from '../cache';

// jest.mock поднимается выше импорта сам (babel-jest)
const mockWrites: string[] = [];
jest.mock('expo-file-system', () => {
  class Directory {
    exists = true;
    create() {}
    list() {
      return [];
    }
  }
  class File {
    exists = true;
    fileName: string;
    constructor(_d: unknown, fileName: string) {
      this.fileName = fileName;
    }
    write() {
      mockWrites.push(this.fileName);
    }
  }
  return { Directory, File, Paths: { cache: '/cache' } };
});
jest.mock('../settings', () => ({ getSettings: () => ({ diskCache: true }) }));

// «когда JS свободен» — в тесте сразу
globalThis.requestIdleCallback = ((cb: () => void) => (cb(), 0)) as unknown as typeof requestIdleCallback;

beforeEach(() => {
  jest.useFakeTimers();
  mockWrites.length = 0;
  setCacheScope('https://srv', 1);
});

it('deferred ждёт persist, обычная запись — 1,5 с', () => {
  setCached('msg_5', { n: 1 }, 'deferred');
  setCached('chats', ['a']);
  jest.advanceTimersByTime(60_000);
  expect(mockWrites).toEqual(['chats.json']);
  setCached('msg_5', { n: 2 }, 'deferred');
  persist('msg_5');
  jest.advanceTimersByTime(2500); // после анимации перехода
  expect(mockWrites).toEqual(['chats.json', 'msg_5.json']);
});

it('уход в фон дописывает отложенное', () => {
  setCached('msg_7', { n: 1 }, 'deferred');
  flush();
  expect(mockWrites).toEqual(['msg_7.json']);
});
