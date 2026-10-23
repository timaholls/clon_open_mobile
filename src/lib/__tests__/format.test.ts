import { dayLabel, parseWhen, previewOf, shortWhen } from '../format';

describe('previewOf', () => {
  it('как превью сервера: удалено / текст / подпись вложения', () => {
    expect(previewOf({ content: 'x', attachment: null, is_revoked: true })).toBe('Сообщение удалено');
    expect(previewOf({ content: '  привет  ', attachment: null, is_revoked: false })).toBe('привет');
    expect(previewOf({ content: '', attachment: { url: 'u', name: 'n', type: 'audio' }, is_revoked: false })).toBe('Голосовое');
  });
});

describe('время в списке', () => {
  it('сегодня — часы, вчера — «Вчера»', () => {
    const now = new Date();
    expect(shortWhen(now.toISOString())).toMatch(/^\d\d:\d\d$/);
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    expect(shortWhen(y.toISOString())).toBe('Вчера');
    expect(dayLabel(now.toISOString())).toBe('Сегодня');
    expect(shortWhen('')).toBe('');
  });
});

describe('parseWhen', () => {
  it('«ДД.ММ ЧЧ:ММ»: прошедшая дата — следующий год, кривое — null', () => {
    const now = new Date(2026, 9, 22, 12, 0);
    expect(parseWhen('24.10 14:30', now)).toEqual(new Date(2026, 9, 24, 14, 30));
    expect(parseWhen(' 1.1 9:05 ', now)).toEqual(new Date(2027, 0, 1, 9, 5));
    expect(parseWhen('31.02 10:00', now)).toBeNull();
    expect(parseWhen('24.10 25:00', now)).toBeNull();
    expect(parseWhen('завтра', now)).toBeNull();
  });
});
