import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Card, IconButton, Row, SectionLabel, Sheet } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { openDm } from '@/lib/nav';
import { SERVERS, useSettings, type ThemeMode } from '@/lib/settings';
import { useColors } from '@/lib/theme';

const THEMES: { key: ThemeMode; label: string }[] = [
  { key: 'dark', label: 'Тёмное' },
  { key: 'light', label: 'Светлое' },
  { key: 'system', label: 'Как в системе' },
];

export default function Settings() {
  const c = useColors();
  const { user, logout } = useAuth();
  const s = useSettings();
  const theme = THEMES.find((t) => t.key === s.theme)!;
  const server = SERVERS.find((x) => x.url === s.server) ?? SERVERS[0];

  // не Alert: на Android он показывает максимум 3 кнопки, «Отмена» терялась
  const [themeSheet, setThemeSheet] = useState(false);
  const pickTheme = () => setThemeSheet(true);

  const pickServer = () =>
    Alert.alert(
      'Сервер',
      'Сессия у каждого сервера своя: на другом может понадобиться войти заново.',
      [...SERVERS.map((x) => ({ text: `${x.label} — ${x.url.replace('https://', '')}`, onPress: () => s.update({ server: x.url }) })), { text: 'Отмена', style: 'cancel' as const }],
    );

  const confirmLogout = () =>
    Alert.alert('Выйти из аккаунта?', undefined, [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Выйти', style: 'destructive', onPress: logout },
    ]);

  const name = user?.full_name || user?.username || '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: c.text }]}>Настройки</Text>
          <IconButton name={s.theme === 'light' ? 'moon-outline' : 'sunny-outline'} label="Сменить тему" onPress={() => s.update({ theme: s.theme === 'light' ? 'dark' : 'light' })} />
        </View>

        <Pressable onPress={() => router.push('/profile')}>
          <Card>
            <View style={styles.profile}>
              <Avatar size={64} url={user?.avatar_url} letter={name[0]} seed={user?.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={{ color: c.textMuted, marginTop: 2 }} numberOfLines={1}>
                  {user?.email}
                </Text>
              </View>
            </View>
          </Card>
        </Pressable>

        <SectionLabel>Ваше пространство</SectionLabel>
        <Card>
          <Row icon="bookmark-outline" label="Избранное" onPress={() => user && openDm(user.id)} />
          <Row icon="folder-outline" label="Папки чатов" onPress={() => router.push('/folders')} />
          <Row icon="notifications-outline" label="Уведомления и звуки" onPress={() => router.push('/notifications')} />
          <Row icon="color-palette-outline" label="Оформление" value={theme.label} onPress={pickTheme} />
        </Card>

        <SectionLabel>Аккаунт</SectionLabel>
        <Card>
          <Row icon="person-outline" label="Редактировать профиль" onPress={() => router.push('/profile')} />
          <Row icon="server-outline" label="Сервер" value={server.label} onPress={pickServer} />
          <Row icon="log-out-outline" label="Выйти" danger onPress={confirmLogout} />
        </Card>

        <SectionLabel>Звук и вибрация</SectionLabel>
        <Card>
          <Row icon="volume-high-outline" label="Звук" right={<Switch value={s.sound} onValueChange={(v) => s.update({ sound: v })} trackColor={{ true: c.accentFill }} />} />
          <Row
            icon="phone-portrait-outline"
            label="Вибрация"
            right={<Switch value={s.vibration} onValueChange={(v) => s.update({ vibration: v })} trackColor={{ true: c.accentFill }} />}
          />
        </Card>

        <Text style={{ color: c.textMuted, textAlign: 'center', marginTop: 24, fontSize: 12 }}>ChatCom · {s.server.replace('https://', '')}</Text>
      </ScrollView>
      <Sheet
        visible={themeSheet}
        onClose={() => setThemeSheet(false)}
        title="Оформление"
        actions={THEMES.map((t) => ({
          label: t.key === s.theme ? `${t.label} ✓` : t.label,
          icon: t.key === 'dark' ? 'moon-outline' : t.key === 'light' ? 'sunny-outline' : 'phone-portrait-outline',
          onPress: () => s.update({ theme: t.key }),
        }))}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  title: { fontSize: 30, fontWeight: '800' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
});
