import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorState, Loading, ScreenHeader } from '@/components/ui';
import { callsAvailable, joinCall } from '@/lib/calls';
import { lkUnavailable } from '@/lib/lk';
import { useColors } from '@/lib/theme';

const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

/** Вход в звонок по ссылке (сайт /messenger/calls/<id>/ или chatcom://call/<id>). */
export default function JoinCall() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const c = useColors();
  const [error] = useState(() => (!id ? 'В ссылке нет звонка' : callsAvailable() ? '' : lkUnavailable));

  useEffect(() => {
    if (!id || !callsAvailable()) return;
    // экран звонка сам покажет «Подключение…» и ошибку сервера (звонок завершён, нет доступа);
    // false — идёт другой звонок, joinCall уже объяснил
    if (joinCall(id)) router.replace('/call');
    else back();
  }, [id]);

  if (!error) return <Loading />;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Звонок" onBack={back} />
      <View style={{ flex: 1 }}>
        <ErrorState text={error} />
        <View style={{ padding: 16 }}>
          <Button title="Назад" kind="secondary" onPress={back} />
        </View>
      </View>
    </SafeAreaView>
  );
}
