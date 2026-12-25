import { shortUrl } from '@/lib/format';

test('короткие ссылки не трогаем, длинные — сайт/…/конец', () => {
  expect(shortUrl('https://ya.ru/x')).toBe('https://ya.ru/x');
  expect(shortUrl('https://reserve.bytegate.ru/app/screen-records/55/')).toBe('reserve.bytegate.ru/…/55');
  expect(shortUrl('https://s3.twcstorage.ru/19ac24f5-8190a88/bytegate-media/message_attachments/cd831c61-88ab-484c-9350-fe0340df6a9b.pdf')).toBe(
    's3.twcstorage.ru/…/cd831c61-8…df6a9b.pdf',
  );
});
