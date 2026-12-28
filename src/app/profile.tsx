import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Press } from '@/components/Press';
import { Bone, Skeleton } from '@/components/Skeleton';
import { Avatar, Card, ErrorState, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api, formFile } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCached } from '@/lib/cache';
import { useColors } from '@/lib/theme';

type Profile = { id: number; username: string; email: string; full_name: string; departments: string[]; avatar_letter: string; avatar_url: string };

// Имя и почту меняет администратор портала — в приложении (как и на сайте) только аватар.
export default function MyProfile() {
  const c = useColors();
  const { user, setUser } = useAuth();
  const [busy, setBusy] = useState(false);

  // Шапка и фото — из useAuth().user (он уже в памяти и сверяется с профилем), ждут только отделы.
  const sync = (r: Profile) => {
    if (user && (user.full_name !== r.full_name || user.avatar_url !== r.avatar_url)) setUser({ ...user, full_name: r.full_name, avatar_url: r.avatar_url });
    return r;
  };
  const { data: p, error, reload, mutate } = useCached('me', () => api<Profile>('/api/profile/').then(sync));
  // ответ на смену аватара — сразу на экран (одного setCached мало: хук держит своё состояние)
  const apply = (r: Profile) => mutate(() => sync(r));

  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Нет доступа', 'Разрешите доступ к фото в настройках.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (r.canceled) return;
    const a = r.assets[0];
    const form = new FormData();
    form.append('avatar', await formFile(a.uri, a.mimeType === 'image/png' ? 'avatar.png' : 'avatar.jpg', a.mimeType || 'image/jpeg'));
    setBusy(true);
    api<Profile>('/api/profile/', { form })
      .then(apply)
      .catch((e) => Alert.alert('Аватар не сохранён', e.message))
      .finally(() => setBusy(false));
  };

  const remove = () => {
    const form = new FormData();
    form.append('action', 'remove_avatar');
    setBusy(true);
    api<Profile>('/api/profile/', { form })
      .then(apply)
      .catch((e) => Alert.alert('Ошибка', e.message))
      .finally(() => setBusy(false));
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Профиль" />
      {user ? (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={{ alignItems: 'center' }}>
            <Press onPress={pick} accessibilityLabel="Сменить фото">
              <Avatar size={110} url={user.avatar_url} letter={p?.avatar_letter ?? (user.full_name || user.username)[0]} seed={user.id} />
              {busy ? <ActivityIndicator color="#fff" style={{ position: 'absolute', top: 45, left: 45 }} /> : null}
            </Press>
            <Text style={{ color: c.text, fontSize: 24, fontWeight: '800', marginTop: 14 }}>{user.full_name || user.username}</Text>
            <Text style={{ color: c.textMuted, marginTop: 4 }}>{user.email}</Text>
          </View>
          <SectionLabel>Фото</SectionLabel>
          <Card>
            <Row icon="image-outline" label="Выбрать новое фото" onPress={pick} />
            {user.avatar_url ? <Row icon="trash-outline" label="Удалить фото" danger onPress={remove} /> : null}
          </Card>
          <SectionLabel>Информация</SectionLabel>
          <Card>
            <Row icon="at-outline" label={user.username} />
            {p ? (
              p.departments.map((d) => <Row key={d} icon="business-outline" label={d} />)
            ) : !error ? (
              <Skeleton style={[styles.rowSkel, { borderBottomColor: c.border }]}>
                <Bone w={20} h={20} />
                <Bone w="55%" h={16} />
              </Skeleton>
            ) : null}
          </Card>
          {!p && error ? <ErrorState text={error} onRetry={reload} /> : null}
          <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 12, textAlign: 'center' }}>Имя, почту и отдел меняет администратор портала.</Text>
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // геометрия Row: иконка 20 и строка текста
  rowSkel: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
