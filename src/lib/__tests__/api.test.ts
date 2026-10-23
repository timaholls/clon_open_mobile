// Подпись должна совпадать с сервером (chatgpt_app/mobile_client_auth.py build_mobile_signature).
// Эталон посчитан там же: hmac(sha256, 'test-secret', 'chatcom-android:1760000000:GET:/messenger/api/user-chats/').
describe('signHeaders', () => {
  it('совпадает с HMAC сервера', () => {
    process.env.EXPO_PUBLIC_MOBILE_API_SECRET = 'test-secret';
    jest.spyOn(Date, 'now').mockReturnValue(1760000000 * 1000);
    jest.isolateModules(() => {
      const { signHeaders } = require('../api');
      expect(signHeaders('get', '/messenger/api/user-chats/')).toEqual({
        'X-ChatCom-Client': 'chatcom-android',
        'X-ChatCom-Timestamp': '1760000000',
        'X-ChatCom-Signature': 'ef1212798112a4f9dd785f444007f5695dccf73be015880b9df0d5f38df4af50',
      });
    });
  });
});

describe('absUrl', () => {
  it('относительный — к серверу, абсолютный и file:// — как есть', () => {
    const { absUrl } = require('../api');
    expect(absUrl('/media/a.jpg')).toBe('https://reserve.bytegate.ru/media/a.jpg');
    expect(absUrl('https://s3.example/x.jpg')).toBe('https://s3.example/x.jpg');
    expect(absUrl('file:///tmp/x.jpg')).toBe('file:///tmp/x.jpg');
    expect(absUrl(null)).toBe('');
  });
});
