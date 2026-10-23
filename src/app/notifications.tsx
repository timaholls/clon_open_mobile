import { useState } from 'react';
import { Alert, Linking, Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Bone, Skeleton } from '@/components/Skeleton';
import { Card, ErrorState, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { cacheScope, setCached, useCached } from '@/lib/cache';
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
  const q = useCached('notif', () => api<{ settings: Channels }>('/messenger/api/notification-settings/').then((r) => r.settings));
  // переключения пользователя — поверх загруженного: оптимистично и с откатом при ошибке
  const [own, setOwn] = useState<Channels | null>(null);
  const ch = own ?? q.data;

  const toggle = (key: keyof Channels, value: boolean) => {
    setOwn((x) => {
      const base = x ?? ch;
      return base ? { ...base, [key]: value } : x;
    });
    const sc = cacheScope();
    api<{ settings: Channels }>('/messenger/api/notification-settings/', { json: { [key]: value } })
      .then((r) => {
        if (sc === cacheScope()) setCached('notif', r.settings, false);
        setOwn(r.settings);
      })
      .catch((e) => {
        setOwn((x) => x && { ...x, [key]: !value });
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
          q.error ? (
            <ErrorState text={q.error} onRetry={q.reload} />
          ) : (
            // строки с переключателем: та же высота, что у настоящих
            <Skeleton>
              <Card>
                {LABELS.map((l, i) => (
                  <View key={l.key} style={[styles.rowSkel, { borderBottomColor: c.border }]}>
                    <Bone w={20} h={20} />
                    <Bone w={(['62%', '40%', '44%', '42%'] as const)[i]} h={16} />
                    <Bone w={51} h={31} r={16} style={{ marginLeft: 'auto' }} />
                  </View>
                ))}
              </Card>
            </Skeleton>
          )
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
          <Row icon="volume-high-outline" label="Звук, пока приложение открыто" right={sw(s.sound, (v) => s.update({ sound: v }))} />
          <Row icon="phone-portrait-outline" label="Вибрация при нажатиях" right={sw(s.vibration, (v) => s.update({ vibration: v }))} />
          {Platform.OS !== 'web' ? (
            <Row icon="settings-outline" label="Уведомления в настройках телефона" onPress={() => Linking.openSettings().catch(() => {})} />
          ) : null}
        </Card>
        {/* закрытое приложение: уведомление рисует система (канал Android, настройки iOS) — переключатели выше на него не влияют */}
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 8 }}>Звук и вибрация уведомлений, когда приложение закрыто, настраиваются в телефоне.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  rowSkel: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
