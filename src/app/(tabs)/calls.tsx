import { SafeAreaView } from 'react-native-safe-area-context';
import { Empty } from '@/components/ui';
import { useColors } from '@/lib/theme';

// Звонки отложены (решение заказчика): кнопка в навигации есть, сам раздел — заглушка.
export default function Calls() {
  const c = useColors();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <Empty icon="call-outline" title="Звонки — скоро" text="Аудио- и видеозвонки появятся в следующих версиях приложения." />
    </SafeAreaView>
  );
}
