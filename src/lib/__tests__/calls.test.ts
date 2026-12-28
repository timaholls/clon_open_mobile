// Состояние звонков по событиям сокета (call_incoming / call_updated / call_ended): входящий, занято,
// ответ на другом устройстве, свои звонки, отказ. LiveKit не нужен — до комнаты дело не доходит.
import * as calls from '../calls';
import type { Call } from '../types';

const mockApi = jest.fn(async (..._args: unknown[]) => ({}));
let mockEmit: (e: object) => void = () => {};
jest.mock('expo-router', () => ({ router: { navigate: jest.fn() } }));
jest.mock('../api', () => ({ api: (...a: unknown[]) => mockApi(...a) }));
jest.mock('../ws', () => ({
  socket: {
    subscribe: (fn: (e: object) => void) => {
      mockEmit = fn;
      return () => {};
    },
  },
}));
jest.mock('../lk', () => ({
  lkReady: true,
  getLk: () => ({}),
  warmLk: jest.fn(),
  lkUnavailable: '',
  playRemoteAudio: jest.fn(),
  audioSession: { start: jest.fn(), stop: jest.fn(), setSpeaker: jest.fn() },
}));

const ME = 1;
const call = (patch: Partial<Call> = {}): Call => ({
  id: 'c1',
  kind: 'direct',
  title: '',
  chat_id: null,
  video: false,
  status: 'ringing',
  created_by: { id: 7, name: 'Анна' },
  participants: [
    { id: ME, name: 'Я', state: 'invited', role: 'member' },
    { id: 7, name: 'Анна', state: 'joined', role: 'host' },
  ],
  my_state: 'invited',
  created_at: '2026-10-22T10:00:00Z',
  started_at: null,
  ended_at: null,
  duration: null,
  scheduled_at: null,
  join_url: '',
  ...patch,
});

describe('звонки', () => {
  beforeEach(() => calls.startCallService(ME));
  afterEach(() => calls.stopCallService());

  it('входящий: экран, повтор события, занято, взяли на другом устройстве', () => {
    mockEmit({ type: 'call_incoming', call: call() });
    expect(calls.getCall().phase).toBe('incoming');
    expect(calls.callFace(calls.getCall()).name).toBe('Анна');
    mockEmit({ type: 'call_incoming', call: call() }); // повтор — тот же звонок
    mockEmit({ type: 'call_incoming', call: call({ id: 'c2', created_by: { id: 8, name: 'Борис' } }) }); // заняты
    expect(calls.getCall().call?.id).toBe('c1');
    mockEmit({ type: 'call_updated', call: call({ status: 'active', my_state: 'joined' }) }); // ответили на сайте
    expect(calls.getCall().phase).toBe('idle');
  });

  it('свой звонок с другого устройства — не звонит; отменённый — молча; отказ уходит на сервер', () => {
    mockEmit({ type: 'call_incoming', call: call({ created_by: { id: ME, name: 'Я' } }) });
    expect(calls.getCall().phase).toBe('idle');
    mockEmit({ type: 'call_incoming', call: call() });
    mockEmit({ type: 'call_ended', call: call({ status: 'cancelled', my_state: 'missed' }) });
    expect(calls.getCall().phase).toBe('idle'); // без «Звонок завершён»
    mockEmit({ type: 'call_incoming', call: call({ id: 'c3' }) });
    calls.declineCall();
    expect(mockApi).toHaveBeenCalledWith('/messenger/api/calls/c3/decline/', { method: 'POST' });
    expect(calls.getCall().phase).toBe('idle');
  });
});
