import { clearCache, getCached, setCacheScope, setCached } from '../cache';

// Чужие данные не видны: память привязана к серверу + пользователю.
describe('кэш по пользователю', () => {
  it('смена пользователя очищает память, без входа ничего не пишется', () => {
    setCacheScope('https://srv', 1);
    setCached('chats', ['a'], false);
    expect(getCached('chats')).toEqual(['a']);
    setCacheScope('https://srv', 2);
    expect(getCached('chats')).toBeUndefined();
    clearCache();
    setCached('chats', ['b'], false);
    expect(getCached('chats')).toBeUndefined();
  });
});
