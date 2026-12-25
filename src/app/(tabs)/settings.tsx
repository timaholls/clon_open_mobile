import { Ionicons } from '@expo/vector-icons';
import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { router } from 'expo-router';
import { Alert, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTabBarSpace } from '@/components/GlassTabBar';
import { Avatar, Card, IconButton, Row, SectionLabel, useCollapsingTitle } from '@/components/ui';
import Animated from 'react-native-reanimated';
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
  const barSpace = useTabBarSpace();
  const { onScroll, bar } = useCollapsingTitle('Настройки');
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
      <Animated.ScrollView contentContainerStyle={{ padding: 16, paddingBottom: barSpace }} onScroll={onScroll} scrollEventThrottle={16}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: c.text }]}>Настройки</Text>
          <IconButton name={dark ? 'sunny-outline' : 'moon-outline'} label="Сменить тему" onPress={() => s.update({ theme: dark ? 'light' : 'dark' })} />
        </View>

        <Pressable onPress={() => router.navigate('/profile')}>
          <Card>
            <View style={styles.profile}>
              <Avatar size={56} url={user?.avatar_url} letter={name[0]} seed={user?.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 }} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={{ color: c.textMuted, marginTop: 2 }} numberOfLines={1}>
                  {user?.email}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </View>
          </Card>
        </Pressable>

        <SectionLabel>Ваше пространство</SectionLabel>
        <Card>
          <Row icon="bookmark-outline" tint="#0ea5e9" label="Избранное" onPress={() => user && openDm(user.id)} />
          <Row icon="folder-outline" tint="#2563eb" label="Папки чатов" onPress={() => router.navigate('/folders')} />
          <Row icon="notifications-outline" tint="#ef4444" label="Уведомления и звуки" onPress={() => router.navigate('/notifications')} />
          <Row icon="color-palette-outline" tint="#8b5cf6" label="Оформление" value={theme.label} onPress={() => router.navigate('/appearance')} />
        </Card>

        <SectionLabel>Аккаунт</SectionLabel>
        <Card>
          <Row icon="person-outline" tint="#64748b" label="Редактировать профиль" onPress={() => router.navigate('/profile')} />
          <Row icon="shield-outline" tint="#475569" label="Учётная запись" onPress={() => router.navigate('/account')} />
          <Row icon="server-outline" tint="#0f766e" label="Сервер" value={server.label} onPress={pickServer} />
          <Row icon="log-out-outline" label="Выйти" danger onPress={confirmLogout} />
        </Card>

        <SectionLabel>Звук и вибрация</SectionLabel>
        <Card>
          <Row
            icon="volume-high-outline" tint="#ec4899"
            label="Звук, пока приложение открыто"
            right={<Switch value={s.sound} onValueChange={(v) => s.update({ sound: v })} trackColor={{ true: c.accentFill }} />}
          />
          <Row
            icon="phone-portrait-outline" tint="#f59e0b"
            label="Вибрация при нажатиях"
            right={<Switch value={s.vibration} onValueChange={(v) => s.update({ vibration: v })} trackColor={{ true: c.accentFill }} />}
          />
          {/* фоновые уведомления рисует система по каналу Android / настройкам iOS — переключатели выше их не трогают */}
          {Platform.OS !== 'web' ? (
            <Row icon="settings-outline" tint="#6b7280" label="Уведомления в настройках телефона" onPress={() => Linking.openSettings().catch(() => {})} />
          ) : null}
        </Card>

        <SectionLabel>Производительность</SectionLabel>
        <Card>
          <Row
            icon="speedometer-outline"
            tint="#f97316"
            label="Упрощённая графика"
            right={<Switch value={s.lite} onValueChange={(v) => s.update({ lite: v })} trackColor={{ true: c.accentFill }} />}
          />
        </Card>
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 8, marginHorizontal: 16 }}>
          Без анимаций, размытия и переходов между экранами — для слабых телефонов: всё открывается сразу.
        </Text>

        <SectionLabel>Безопасность</SectionLabel>
        <Card>
          <Row icon="finger-print-outline" tint="#15803d" label="Вход по Face ID / отпечатку" right={<Switch value={s.lock} onValueChange={toggleLock} trackColor={{ true: c.accentFill }} />} />
          <Row
            icon="save-outline" tint="#0284c7"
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
      </Animated.ScrollView>
      {bar}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2, marginBottom: 12, minHeight: 52 },
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 12 },
});
