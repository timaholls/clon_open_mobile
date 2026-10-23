import { pickEvictions } from '../cache';

// Офлайн-кэш ограничен по семействам: удаляются самые давние файлы своего семейства, чужие не трогаются.
describe('вытеснение файлов кэша', () => {
  it('оставляет max самых свежих файлов префикса', () => {
    const f = (name: string, lastModified: number | null) => ({ name, lastModified });
    const files = [f('msg_1.json', 10), f('msg_2.json', 30), f('user_1.json', 1), f('msg_3.json', null), f('msg_4.json', 20)];
    expect(pickEvictions(files, 'msg_', 2).map((x) => x.name)).toEqual(['msg_1.json', 'msg_3.json']);
    expect(pickEvictions(files, 'user_', 1)).toEqual([]);
  });
});
