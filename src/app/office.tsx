import type { DomWebView as WebViewType } from '@expo/dom-webview';
import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { shareAttachment } from '@/components/media';
import { Button, Empty, IconButton, Loading, ScreenHeader } from '@/components/ui';
import { fetchPage } from '@/lib/api';
import { useStableCallback } from '@/lib/hooks';
import { officePage, parseMessage, parseOffice } from '@/lib/office';
import { useColors, useIsDark } from '@/lib/theme';
import type { Attachment } from '@/lib/types';

// большой документ сервер готовит долго, но не бесконечно
const SLOW_MS = 60_000;

/** Просмотр Word, Excel и презентаций внутри приложения (lib/office.ts). */
export default function Office() {
  const c = useColors();
  const dark = useIsDark();
  const p = useLocalSearchParams<{ id: string; name: string; url: string; type: string }>();
  const id = Number(p.id);
  const [uri, setUri] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  const share = () => shareAttachment({ url: p.url, name: p.name, type: p.type } as Attachment, id).catch((e: any) => Alert.alert('Не удалось открыть файл', e.message));

  // тема — на момент открытия: перезагружать документ при её смене незачем
  const show = useStableCallback((html: string | null, file: File) => {
    const doc = html && parseOffice(html);
    if (!doc) return setError('Просмотр документов на сервере не настроен');
    file.write(officePage(doc, dark));
    setUri(file.uri);
  });
  const onSlow = useStableCallback(() => {
    if (!ready) setError('Документ не открылся за минуту');
  });

  useEffect(() => {
    let live = true;
    // в странице подписанная ссылка на документ — после просмотра её не оставляем
    const file = new File(Paths.cache, `office_${id}.html`);
    fetchPage(`/messenger/office/${id}/`)
      .then((html) => {
        if (live) show(html, file);
      })
      .catch((e: any) => live && setError(e.message));
    const slow = setTimeout(onSlow, SLOW_MS);
    return () => {
      live = false;
      clearTimeout(slow);
      if (file.exists) file.delete();
    };
  }, [id, attempt, show, onSlow]);

  const onMessage = (e: { nativeEvent: { data: string } }) => {
    const m = parseMessage(e.nativeEvent.data);
    if (m?.type === 'ready') setReady(true);
    else if (m && !ready) setError(m.text || 'Документ не открылся');
  };
  const retry = () => {
    setError('');
    setUri('');
    setReady(false);
    setAttempt((n) => n + 1);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title={p.name || 'Документ'} onBack={() => router.back()} right={<IconButton name="share-outline" label="Сохранить или открыть в другом приложении" size={44} onPress={share} />} />
      {error ? (
        <Empty icon="document-text-outline" title="Не удалось показать" text={error}>
          <View style={{ gap: 10, marginTop: 18, alignSelf: 'stretch' }}>
            <Button title="Открыть в другом приложении" onPress={share} />
            <Button title="Повторить" kind="secondary" onPress={retry} />
          </View>
        </Empty>
      ) : (
        <View style={{ flex: 1 }}>
          {uri ? <WebView key={uri + attempt} source={{ uri }} onMessage={onMessage} style={StyleSheet.absoluteFill} /> : null}
          {ready ? null : (
            <Animated.View exiting={FadeOut.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
              <Loading />
            </Animated.View>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

// сюда попадают, только если веб-окно в сборке есть (openOffice): импорт наверху уронил бы старую
function WebView(props: React.ComponentProps<typeof WebViewType>) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DomWebView } = require('@expo/dom-webview') as { DomWebView: typeof WebViewType };
  return <DomWebView {...props} />;
}
