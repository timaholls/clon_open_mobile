import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AttachmentsTabs } from '@/components/AttachmentsTabs';
import { Avatar, Button, Card, Empty, Loading, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { openDm } from '@/lib/nav';
import { useColors } from '@/lib/theme';

type Profile = {
  id: number;
  name: string;
  username: string;
  department: string;
  status: 'Online' | 'Offline';
  activity_label: string;
  avatar_letter: string;
  avatar_url: string;
  dm_chat_id: number | null;
  is_self: boolean;
  shared_groups: { id: number; title: string }[];
};

export default function UserProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const [p, setP] = useState<Profile | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Profile>(`/messenger/api/user-profile/${id}/`).then(setP).catch((e) => setError(e.message));
  }, [id]);

  if (error)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScreenHeader title="Профиль" />
        <Empty icon="person-outline" title="Профиль не открылся" text={error} />
      </SafeAreaView>
    );
  if (!p) return <Loading />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Профиль" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={{ alignItems: 'center' }}>
          <Avatar size={104} url={p.avatar_url} letter={p.avatar_letter} online={p.status === 'Online'} seed={p.id} />
          <Text style={[styles.name, { color: c.text }]}>{p.name}</Text>
          <Text style={{ color: p.status === 'Online' ? c.accent : c.textMuted, marginTop: 4 }}>{p.activity_label}</Text>
        </View>
        {!p.is_self ? (
          <View style={{ marginTop: 20 }}>
            <Button title="Написать" onPress={() => openDm(p.id)} />
          </View>
        ) : null}

        <SectionLabel>Информация</SectionLabel>
        <Card>
          {p.username ? <Row icon="at-outline" label={p.username} /> : null}
          <Row icon="business-outline" label={p.department || 'Отдел не указан'} />
        </Card>

        {p.shared_groups.length ? (
          <>
            <SectionLabel>Общие группы</SectionLabel>
            <Card>
              {p.shared_groups.map((g) => (
                <Row key={g.id} icon="people-outline" label={g.title} onPress={() => router.push({ pathname: '/chat/[id]', params: { id: String(g.id) } })} />
              ))}
            </Card>
          </>
        ) : null}

        {!p.is_self ? (
          <>
            <SectionLabel>Вложения</SectionLabel>
            <AttachmentsTabs path={`/messenger/api/chat-attachments/${p.id}/`} />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
});
