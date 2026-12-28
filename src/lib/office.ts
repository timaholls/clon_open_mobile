import { requireOptionalNativeModule } from 'expo';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import type { Attachment } from './types';

// Просмотр Word, Excel и презентаций — тем же ONLYOFFICE, что на сайте (сервер: messenger/office.py).
// Берём у сервера его страницу просмотра, а показываем свою: в ней тот же подписанный документ, но
// редактор в мобильном виде и без шапки сайта.

/** Список — как DOCUMENT_TYPES на сервере и MESSENGER_OFFICE_EXT на сайте. */
const EXT = /\.(docx?|odt|rtf|txt|xlsx?|ods|csv|pptx?|odp)$/i;

/** Есть ли в сборке веб-окно: оно приходит вместе с expo, но сборка могла быть старой. */
const hasWebView = Platform.OS !== 'web' && !!requireOptionalNativeModule('ExpoDomWebViewModule');

export const isOffice = (name?: string | null) => EXT.test((name ?? '').trim());

/** Открыть вложение в просмотре; не документ или нечем показать — false. */
export function openOffice(a: Pick<Attachment, 'url' | 'name' | 'type'>, messageId: number) {
  if (!hasWebView || messageId <= 0 || !isOffice(a.name)) return false;
  router.navigate({ pathname: '/office', params: { id: String(messageId), name: a.name ?? '', url: a.url ?? '', type: a.type ?? '' } });
  return true;
}

export type OfficeDoc = { config: Record<string, any>; api: string };

/** Документ со страницы просмотра. Нет его там — просмотр на сервере не настроен. */
export function parseOffice(html: string): OfficeDoc | null {
  const config = /<script id="kf-onlyoffice-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const api = /<script src="(https?:\/\/[^"]+\/api\/documents\/api\.js[^"]*)"/.exec(html)?.[1];
  if (!config || !api) return null;
  try {
    return { config: JSON.parse(config), api };
  } catch {
    return null;
  }
}

/** Сообщение страницы просмотра; чужое (его может прислать и сам редактор) — null. */
export function parseMessage(data: string): { type: 'ready' | 'error'; text?: string } | null {
  try {
    const m = JSON.parse(data);
    return m?.type === 'ready' || m?.type === 'error' ? m : null;
  } catch {
    return null;
  }
}

/** Своя страница с просмотром. О готовности и ошибке сообщает приложению: ready, error. */
export function officePage({ config, api }: OfficeDoc, dark: boolean) {
  const view = {
    ...config,
    type: 'mobile',
    width: '100%',
    height: '100%',
    editorConfig: { ...config.editorConfig, customization: { ...config.editorConfig?.customization, uiTheme: dark ? 'default-dark' : 'default-light' } },
  };
  // Страница открыта из файла, а такой веб-окно Android даёт читать файлы приложения. Поэтому ей можно
  // только скрипт просмотра и окно с документом: ни запросов, ни других адресов.
  const docs = /^https?:\/\/[^/]+/.exec(api)?.[0];
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' ${docs}; frame-src ${docs}`;
  // «<» в имени файла не должен закрыть скрипт
  const json = JSON.stringify(view).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;overflow:hidden;background:${dark ? '#111' : '#fff'}}</style></head><body><div id="doc"></div>
<script>function say(t,d){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type:t,text:d}))}</script>
<script src="${api}" onerror="say('error','Сервер просмотра недоступен')"></script>
<script>
if(window.DocsAPI){var c=${json};
c.events={onDocumentReady:function(){say('ready')},onError:function(e){say('error',e&&e.data&&e.data.errorDescription)}};
new DocsAPI.DocEditor('doc',c)}
</script></body></html>`;
}
