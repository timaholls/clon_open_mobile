import { noticeText } from '../notices';

test('строка с адресом уходит в кнопку, адрес посреди фразы остаётся', () => {
  const u = 'https://bytegate.ru/r/1';
  expect(noticeText(`Отчёт готов\nОткрыть: ${u}`, u)).toBe('Отчёт готов');
  expect(noticeText(`Отчёт готов\n${u}`, u)).toBe('Отчёт готов');
  expect(noticeText(`Смотрите ${u} сегодня`, u)).toBe(`Смотрите ${u} сегодня`);
  expect(noticeText('Без адреса', null)).toBe('Без адреса');
});
