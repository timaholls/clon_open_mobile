import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Switch, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { useSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';

type Channels = { mobile: boolean; web_push: boolean; telegram: boolean; bitrix: boolean };
const LABELS: { key: keyof Channels; label: string; icon: any }[] = [
  { key: 'mobile', label: 'На телефон (это приложение)', icon: 'phone-portrait-outline' },
  { key: 'web_push', label: 'В браузере', icon: 'globe-outline' },
  { key: 'telegram', label: 'В Telegram', icon: 'paper-plane-outline' },
  { key: 'bitrix', label: 'В Bitrix24', icon: 'briefcase-outline' },
];

export default function Notifications() {
  const c = useColors();
  const s = useSettings();
  const [ch, setCh] = useState<Channels | null>(null);

  useEffect(() => {
    api<{ settings: Channels }>('/messenger/api/notification-settings/')
      .then((r) => setCh(r.settings))
      .catch((e) => Alert.alert('Ошибка', e.message));
  }, []);

  const toggle = (key: keyof Channels, value: boolean) => {
    setCh((x) => x && { ...x, [key]: value });
    api<{ settings: Channels }>('/messenger/api/notification-settings/', { json: { [key]: value } })
      .then((r) => setCh(r.settings))
      .catch((e) => {
        setCh((x) => x && { ...x, [key]: !value });
        Alert.alert('Не сохранено', e.message);
      });
  };

  const sw = (value: boolean, onChange: (v: boolean) => void) => <Switch value={value} onValueChange={onChange} trackColor={{ true: c.accentFill }} />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Уведомления и звуки" />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <SectionLabel>Куда присылать о новых сообщениях</SectionLabel>
        {!ch ? (
          <ActivityIndicator color={c.accent} />
        ) : (
          <Card>
            {LABELS.map((l) => (
              <Row key={l.key} icon={l.icon} label={l.label} right={sw(ch[l.key], (v) => toggle(l.key, v))} />
            ))}
          </Card>
        )}
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 8 }}>Настройки общие с сайтом. Отдельный чат можно заглушить в его меню.</Text>

        <SectionLabel>В приложении</SectionLabel>
        <Card>
          <Row icon="volume-high-outline" label="Звук уведомлений" right={sw(s.sound, (v) => s.update({ sound: v }))} />
          <Row icon="phone-portrait-outline" label="Вибрация" right={sw(s.vibration, (v) => s.update({ vibration: v }))} />
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}
