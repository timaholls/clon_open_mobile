import { isOffice, officePage, parseMessage, parseOffice } from '../office';

jest.mock('expo-router', () => ({ router: { navigate: jest.fn() } }));

// как отдаёт сервер: templates/asist_app/knowledge_file_edit.html, фильтр json_script
const PAGE = `<title>x</title><script id="kf-onlyoffice-config" type="application/json">{"type": "desktop", "documentType": "word", "document": {"title": "\\u003C/script\\u003E Отчёт.docx", "key": "msg-5-ab"}, "editorConfig": {"mode": "view", "lang": "ru"}, "token": "T"}</script>
<script src="https://docs.example.ru/web-apps/apps/api/documents/api.js"></script>`;

test('какие файлы открываются в просмотре', () => {
  expect(['Отчёт.docx', 'смета.XLSX ', 'a.pdf', 'фото.jpg', null].map(isOffice)).toEqual([true, true, false, false, false]);
});

test('документ со страницы сервера — в своей странице, в мобильном виде и с той же подписью', () => {
  const doc = parseOffice(PAGE)!;
  expect(doc.api).toBe('https://docs.example.ru/web-apps/apps/api/documents/api.js');
  const html = officePage(doc, true);
  const view = JSON.parse(/var c=(\{.*\});/.exec(html)![1]);
  expect(view).toMatchObject({ type: 'mobile', token: 'T', document: { key: 'msg-5-ab', title: '</script> Отчёт.docx' }, editorConfig: { mode: 'view', customization: { uiTheme: 'default-dark' } } });
  expect(html).not.toContain('</script> Отчёт'); // имя файла не закрывает скрипт
  // странице из файла доступны файлы приложения: разрешён только сервер документов, запросов — никаких
  expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' https://docs.example.ru; frame-src https://docs.example.ru"`);
});

test('просмотр не настроен — документа нет', () => {
  expect(parseOffice('<html>другая страница</html>')).toBeNull();
});

test('сообщения страницы: чужие не роняют экран', () => {
  expect(parseMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
  expect([parseMessage('привет'), parseMessage('null'), parseMessage('{"type":"x"}')]).toEqual([null, null, null]);
});
