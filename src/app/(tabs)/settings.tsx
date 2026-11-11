import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { router } from 'expo-router';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Card, IconButton, Row, SectionLabel } from '@/components/ui';
import { canUseLock } from '@/components/AppLock';
import { useAuth } from '@/lib/auth';
import { dropDiskCache } from '@/lib/cache';
import { openDm } from '@/lib/nav';
import { SERVERS, THEMES, useSettings } from '@/lib/settings';
import { useColors, useIsDark } from '@/lib/theme';

// Какая сборка стоит — по ней видно, обновился ли APK (номер сборки растёт с каждой: autoIncrement в eas.json).
// В Expo Go нативная версия — самого Expo Go, её не показываем.
const APP_VERSION =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient
    ? 'Expo Go'
    : Application.nativeApplicationVersion
      ? `версия ${Application.nativeApplicationVersion} (сборка ${Application.nativeBuildVersion})`
      : '';

export default function Settings() {
  const c = useColors();
  // по фактической теме, а не по настройке: при «Как в системе» и светлом телефоне первое
  // нажатие ставило 'light' — визуально ничего не менялось
  const dark = useIsDark();
  const { user, logout } = useAuth();
  const s = useSettings();
  const theme = THEMES.find((t) => t.key === s.theme)!;
  const server = SERVERS.find((x) => x.url === s.server) ?? SERVERS[0];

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

  const toggleLock = async (v: boolean) => {
    if (v && !(await canUseLock())) {
      return Alert.alert('Недоступно', 'На телефоне не настроены Face ID или отпечаток пальца.');
    }
    s.update({ lock: v });
  };
  // выключили — стираем уже сохранённое на диске, в памяти до перезапуска остаётся
  const toggleDisk = (v: boolean) => {
    s.update({ diskCache: v });
    if (!v) dropDiskCache();
  };

  const name = user?.full_name || user?.username || '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: c.text }]}>Настройки</Text>
          <IconButton name={dark ? 'sunny-outline' : 'moon-outline'} label="Сменить тему" onPress={() => s.update({ theme: dark ? 'light' : 'dark' })} />
        </View>

        <Pressable onPress={() => router.navigate('/profile')}>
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
          <Row icon="folder-outline" label="Папки чатов" onPress={() => router.navigate('/folders')} />
          <Row icon="notifications-outline" label="Уведомления и звуки" onPress={() => router.navigate('/notifications')} />
          <Row icon="color-palette-outline" label="Оформление" value={theme.label} onPress={() => router.navigate('/appearance')} />
        </Card>

        <SectionLabel>Аккаунт</SectionLabel>
        <Card>
          <Row icon="person-outline" label="Редактировать профиль" onPress={() => router.navigate('/profile')} />
          <Row icon="server-outline" label="Сервер" value={server.label} onPress={pickServer} />
          <Row icon="log-out-outline" label="Выйти" danger onPress={confirmLogout} />
        </Card>

        <SectionLabel>Звук и вибрация</SectionLabel>
        <Card>
          <Row
            icon="volume-high-outline"
            label="Звук, пока приложение открыто"
            right={<Switch value={s.sound} onValueChange={(v) => s.update({ sound: v })} trackColor={{ true: c.accentFill }} />}
          />
          <Row
            icon="phone-portrait-outline"
            label="Вибрация при нажатиях"
            right={<Switch value={s.vibration} onValueChange={(v) => s.update({ vibration: v })} trackColor={{ true: c.accentFill }} />}
          />
          {/* фоновые уведомления рисует система по каналу Android / настройкам iOS — переключатели выше их не трогают */}
          {Platform.OS !== 'web' ? (
            <Row icon="settings-outline" label="Уведомления в настройках телефона" onPress={() => Linking.openSettings().catch(() => {})} />
          ) : null}
        </Card>

        <SectionLabel>Безопасность</SectionLabel>
        <Card>
          <Row icon="finger-print-outline" label="Вход по Face ID / отпечатку" right={<Switch value={s.lock} onValueChange={toggleLock} trackColor={{ true: c.accentFill }} />} />
          <Row
            icon="save-outline"
            label="Хранить переписку на устройстве"
            right={<Switch value={s.diskCache} onValueChange={toggleDisk} trackColor={{ true: c.accentFill }} />}
          />
        </Card>
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 8 }}>
          С блокировкой экран прячется и в переключателе приложений. Без хранения на устройстве чаты при каждом запуске грузятся заново.
        </Text>

        <Text style={{ color: c.textMuted, textAlign: 'center', marginTop: 24, fontSize: 12 }} selectable>
          ChatCom{APP_VERSION ? ` · ${APP_VERSION}` : ''} · {s.server.replace('https://', '')}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  title: { fontSize: 30, fontWeight: '800' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
});
