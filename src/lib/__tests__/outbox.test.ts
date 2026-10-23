import { Alert } from 'react-native';
import { ApiError } from '../api';
import { setCached } from '../cache';
import { sendMessage } from '../messages';
import { dropOutbox, enqueue, flushOutbox, resetOutbox, subscribeOutbox } from '../outbox';

jest.mock('../messages', () => ({ sendMessage: jest.fn() }));
jest.mock('../ws', () => ({ socket: { subscribe: jest.fn() } }));
jest.mock('../cache', () => ({ readCached: jest.fn(async () => 'черновик'), setCached: jest.fn() }));

const send = sendMessage as jest.Mock;
const offline = () => Promise.reject(new ApiError('нет сети', 0));
const item = (id: number, content: string) => ({ chatId: 1, target: { chatId: 1, isGroup: true }, content, replyTo: null, pending: { id } as any });
const sent = () => send.mock.calls.map((c) => c[1].content);
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => send.mockReset());
afterEach(() => resetOutbox()); // и таймер повтора

describe('очередь отправки', () => {
  it('новое не обгоняет ждущее сети; повторы — с тем же client_nonce', async () => {
    send.mockImplementationOnce(offline);
    enqueue(item(-2, 'A'));
    await flushOutbox();
    send.mockImplementationOnce(offline);
    enqueue(item(-1, 'B')); // A всё ещё без сети — B ждёт за ним
    await flushOutbox();
    expect(sent()).toEqual(['A', 'A']);

    send.mockImplementation(async (_t, o) => ({ id: o.content === 'A' ? 10 : 11 }));
    await flushOutbox();
    expect(sent()).toEqual(['A', 'A', 'A', 'B']);
    const nonces = send.mock.calls.filter((c) => c[1].content === 'A').map((c) => c[1].nonce);
    expect(new Set(nonces).size).toBe(1);
    expect(nonces[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('одновременные проходы не шлют параллельно', async () => {
    let release!: () => void;
    send.mockImplementationOnce(() => new Promise((r) => (release = () => r({ id: 1 }))));
    enqueue(item(-5, 'X'));
    flushOutbox();
    flushOutbox();
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await flushOutbox();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('эхо сокета забрало сообщение — без повтора, очередь идёт дальше', async () => {
    let fail!: () => void;
    send.mockImplementationOnce(() => new Promise((_, rej) => (fail = () => rej(new ApiError('таймаут', 0)))));
    send.mockResolvedValueOnce({ id: 2 });
    enqueue(item(-9, 'P'));
    enqueue(item(-8, 'Q'));
    await tick();
    dropOutbox(-9);
    fail();
    await flushOutbox();
    expect(sent()).toEqual(['P', 'Q']);
  });

  it('отказ сервера: событие failed, текст — в конец черновика чата', async () => {
    const events: any[] = [];
    const unsub = subscribeOutbox((e) => events.push(e));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    send.mockRejectedValueOnce(new ApiError('Нет доступа', 403));
    enqueue(item(-7, 'текст'));
    await flushOutbox();
    expect(events).toEqual([expect.objectContaining({ type: 'failed', chatId: 1, tempId: -7 })]);
    expect(setCached).toHaveBeenCalledWith('draft_1', 'черновик\nтекст');
    expect(alert).toHaveBeenCalled();
    unsub();
  });
});
