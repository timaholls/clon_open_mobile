import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Card, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/lib/theme';

type Profile = { id: number; username: string; email: string; full_name: string; departments: string[]; avatar_letter: string; avatar_url: string };

// Имя и почту меняет администратор портала — в приложении (как и на сайте) только аватар.
export default function MyProfile() {
  const c = useColors();
  const { user, setUser } = useAuth();
  const [p, setP] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (r: Profile) => {
    setP(r);
    if (user) setUser({ ...user, full_name: r.full_name, avatar_url: r.avatar_url });
  };

  useEffect(() => {
    api<Profile>('/api/profile/').then(apply).catch((e) => Alert.alert('Ошибка', e.message));
  }, []);

  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Нет доступа', 'Разрешите доступ к фото в настройках.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (r.canceled) return;
    const a = r.assets[0];
    const form = new FormData();
    form.append('avatar', { uri: a.uri, name: a.fileName || 'avatar.jpg', type: a.mimeType || 'image/jpeg' } as any);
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
      {!p ? (
        <ActivityIndicator color={c.accent} style={{ margin: 32 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={{ alignItems: 'center' }}>
            <Pressable onPress={pick} accessibilityLabel="Сменить фото">
              <Avatar size={110} url={p.avatar_url} letter={p.avatar_letter} seed={p.id} />
              {busy ? <ActivityIndicator color="#fff" style={{ position: 'absolute', top: 45, left: 45 }} /> : null}
            </Pressable>
            <Text style={{ color: c.text, fontSize: 24, fontWeight: '800', marginTop: 14 }}>{p.full_name || p.username}</Text>
            <Text style={{ color: c.textMuted, marginTop: 4 }}>{p.email}</Text>
          </View>
          <SectionLabel>Фото</SectionLabel>
          <Card>
            <Row icon="image-outline" label="Выбрать новое фото" onPress={pick} />
            {p.avatar_url ? <Row icon="trash-outline" label="Удалить фото" danger onPress={remove} /> : null}
          </Card>
          <SectionLabel>Информация</SectionLabel>
          <Card>
            <Row icon="at-outline" label={p.username} />
            {p.departments.map((d) => (
              <Row key={d} icon="business-outline" label={d} />
            ))}
          </Card>
          <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 12, textAlign: 'center' }}>Имя, почту и отдел меняет администратор портала.</Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
