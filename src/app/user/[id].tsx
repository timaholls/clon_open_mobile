import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AttachmentsTabs } from '@/components/AttachmentsTabs';
import { ProfileSkeleton } from '@/components/Skeleton';
import { Avatar, Button, Card, ErrorState, IconButton, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { startCall } from '@/lib/calls';
import { openChat, openDm } from '@/lib/nav';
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
  const navigation = useNavigation();
  const { data: p, error, reload } = useCached(`user_${id}`, () => api<Profile>(`/messenger/api/user-profile/${id}/`), true);
  const [more, setMore] = useState(0);
  const lastH = useRef(0);

  // Профиль открыт из шапки этого же личного чата — возвращаемся в него, а не кладём вторую копию в стек.
  const write = (u: Profile) => {
    const s = navigation.getState();
    const prev = s?.routes[s.index - 1];
    const pp = prev?.params as { id?: string; user?: string } | undefined;
    if (prev?.name === 'chat/[id]' && (pp?.user === String(u.id) || (!!u.dm_chat_id && pp?.id === String(u.dm_chat_id)))) navigation.goBack();
    else openDm(u.id);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title={p?.is_self ? 'Избранное' : 'Профиль'} />
      {p ? (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          scrollEventThrottle={100}
          onScroll={({ nativeEvent: e }) => {
            // у низа — следующая порция медиа; по высоте контента — не чаще раза на порцию
            if (e.contentSize.height !== lastH.current && e.contentOffset.y + e.layoutMeasurement.height > e.contentSize.height - 600) {
              lastH.current = e.contentSize.height;
              setMore((n) => n + 1);
            }
          }}
        >
          <View style={{ alignItems: 'center' }}>
            {p.is_self ? (
              <Avatar size={104} icon="bookmark" />
            ) : (
              <Avatar size={104} url={p.avatar_url} letter={p.avatar_letter} online={p.status === 'Online'} seed={p.id} />
            )}
            <Text style={[styles.name, { color: c.text }]}>{p.is_self ? 'Избранное' : p.name}</Text>
            <Text
              style={{
                color: p.status === 'Online' && !p.is_self ? c.accent : c.textMuted,
                marginTop: 4,
              }}
            >
              {p.is_self ? 'заметки для себя' : p.activity_label}
            </Text>
          </View>
          {!p.is_self ? (
            <View style={{ marginTop: 20, flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Button title="Написать" onPress={() => write(p)} />
              </View>
              <IconButton name="call-outline" size={52} label="Аудиозвонок" onPress={() => startCall({ user_id: p.id }, false, { name: p.name, avatar: p.avatar_url })} />
              <IconButton name="videocam-outline" size={52} label="Видеозвонок" onPress={() => startCall({ user_id: p.id }, true, { name: p.name, avatar: p.avatar_url })} />
            </View>
          ) : null}

          {!p.is_self ? (
            <>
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
                      <Row key={g.id} icon="people-outline" label={g.title} onPress={() => openChat(g.id)} />
                    ))}
                  </Card>
                </>
              ) : null}
            </>
          ) : null}

          {/* у «Избранного» профиля нет, но вложения — свои, их и показываем */}
          <SectionLabel>Вложения</SectionLabel>
          <AttachmentsTabs path={`/messenger/api/chat-attachments/${p.id}/`} more={more} />
        </ScrollView>
      ) : error ? (
        <ErrorState text={error} onRetry={reload} />
      ) : (
        <View style={{ padding: 16 }}>
          <ProfileSkeleton />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
});
