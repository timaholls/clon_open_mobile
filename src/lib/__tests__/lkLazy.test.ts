// Библиотека звонков не должна грузиться при запуске: jest берёт lk.native.tsx, как телефон.
import { NativeModules } from 'react-native';

const mockLoaded = jest.fn();
jest.mock('expo', () => ({ isRunningInExpoGo: () => false })); // jest-expo изображает Expo Go
jest.mock('expo-audio', () => ({ setAudioModeAsync: jest.fn(async () => {}) }));
jest.mock('../lkCore', () => {
  mockLoaded();
  return { LK: { Room: 'Room' }, rn: { AudioSession: {} } };
});

test('загружается по надобности и один раз, а на старте WebRTC не трогаем', () => {
  const webrtc = jest.fn();
  Object.defineProperty(NativeModules, 'WebRTCModule', { get: webrtc, configurable: true });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lk = require('../lk') as typeof import('../lk');
  expect(lk.lkReady).toBe(true);
  lk.audioSession.stop(); // после несостоявшегося звонка — тоже без загрузки
  expect(mockLoaded).not.toHaveBeenCalled();
  expect(webrtc).not.toHaveBeenCalled();
  lk.warmLk();
  expect(lk.getLk()).toEqual({ Room: 'Room' });
  expect(mockLoaded).toHaveBeenCalledTimes(1);
});
