import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorState, ScreenHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { loadChats } from '@/lib/chats';
import { useColors } from '@/lib/theme';

/** Вступление в группу по ссылке-приглашению (?t=<token>): из ссылки в чате или извне. */
export default function Join() {
  const { t } = useLocalSearchParams<{ t?: string }>();
  const c = useColors();
  const [error, setError] = useState(t ? '' : 'В ссылке нет приглашения');

  useEffect(() => {
    if (!t) return;
    let alive = true;
    api<{ success: boolean; chat_id: number; error?: string }>('/messenger/api/join-group/', { json: { token: t } })
      .then((r) => {
        if (!alive) return;
        if (!r?.chat_id) return setError(r?.error || 'Не удалось вступить в группу');
        loadChats();
        // replace: «назад» из группы ведёт туда, откуда пришли, а не на этот экран
        router.replace({ pathname: '/chat/[id]', params: { id: String(r.chat_id) } });
      })
      .catch((e) => alive && setError(e.status === 404 ? 'Сервер пока не поддерживает приглашения' : e.message));
    return () => {
      alive = false;
    };
  }, [t]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Приглашение" onBack={back} />
      {error ? (
        <View style={{ flex: 1 }}>
          <ErrorState text={error} />
          <View style={{ padding: 16 }}>
            <Button title="Назад" kind="secondary" onPress={back} />
          </View>
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
          <ActivityIndicator color={c.accent} size="large" />
          <Text style={{ color: c.textMuted }}>Вступаем в группу…</Text>
        </View>
      )}
    </SafeAreaView>
  );
}
