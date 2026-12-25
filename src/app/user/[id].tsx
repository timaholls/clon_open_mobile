import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AttachmentsTabs } from '@/components/AttachmentsTabs';
import { ChatQuickActions } from '@/components/ChatQuickActions';
import { Gallery } from '@/components/media';
import { ProfileSkeleton } from '@/components/Skeleton';
import { AVATAR_IN, Avatar, ErrorState } from '@/components/ui';
import Animated from 'react-native-reanimated';
import { absUrl, api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { startCall } from '@/lib/calls';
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
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [photo, setPhoto] = useState(false);
  const { data: p, error, reload } = useCached(`user_${id}`, () => api<Profile>(`/messenger/api/user-profile/${id}/`), true);

  // Профиль открыт из шапки этого же личного чата — «сообщение» не нужно: назад и есть чат
  const chatBelow = (u: Profile) => {
    const s = navigation.getState();
    const prev = s?.routes[s.index - 1];
    const pp = prev?.params as { id?: string; user?: string } | undefined;
    return prev?.name === 'chat/[id]' && (pp?.user === String(u.id) || (!!u.dm_chat_id && pp?.id === String(u.dm_chat_id)));
  };

  return (
    // как профиль в Telegram: без шапки — круглая «назад» поверх, крупный аватар, плитки действий
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      {p ? (
        // экран целиком — список вложений, профиль — его шапка (виртуализация сетки медиа)
        <AttachmentsTabs
          path={`/messenger/api/chat-attachments/${p.id}/`}
          groups={p.is_self ? undefined : p.shared_groups}
          header={
            <>
              <View style={{ alignItems: 'center', paddingTop: 8 }}>
                <Animated.View entering={AVATAR_IN}>
                {p.is_self ? (
                  <Avatar size={120} icon="bookmark" />
                ) : (
                  // фото — на весь экран по тапу; без фото (буква) нажимать нечего
                  <Pressable disabled={!p.avatar_url} onPress={() => setPhoto(true)} accessibilityLabel="Фото профиля" accessibilityRole="imagebutton">
                    <Avatar size={120} url={p.avatar_url} letter={p.avatar_letter} seed={p.id} />
                  </Pressable>
                )}
                </Animated.View>
                <Text style={[styles.name, { color: c.text }]} numberOfLines={2}>
                  {p.is_self ? 'Избранное' : p.name}
                </Text>
                <Text style={{ color: p.status === 'Online' && !p.is_self ? c.accent : c.textMuted, marginTop: 4, fontSize: 16 }}>
                  {p.is_self ? 'заметки для себя' : p.activity_label}
                </Text>
              </View>

              <ChatQuickActions
                chatId={p.dm_chat_id}
                userId={p.id}
                isGroup={false}
                onMessage={chatBelow(p) ? undefined : () => openDm(p.id)}
                onCall={p.is_self ? undefined : () => startCall({ user_id: p.id }, false, { name: p.name, avatar: p.avatar_url })}
              />

              {!p.is_self ? (
                <View style={[styles.info, { backgroundColor: c.surface }]}>
                  {p.username ? (
                    <>
                      <Text style={[styles.infoLabel, { color: c.text }]}>имя пользователя</Text>
                      <Text style={[styles.infoValue, { color: c.accent }]} selectable>
                        @{p.username}
                      </Text>
                    </>
                  ) : null}
                  <View style={[p.username && styles.infoSep, { borderTopColor: c.border }]}>
                    <Text style={[styles.infoLabel, { color: c.text }]}>отдел</Text>
                    <Text style={[styles.infoValue, { color: p.department ? c.text : c.textMuted }]}>{p.department || 'не указан'}</Text>
                  </View>
                </View>
              ) : null}
              <View style={{ height: 20 }} />
            </>
          }
        />
      ) : error ? (
        <ErrorState text={error} onRetry={reload} />
      ) : (
        <View style={{ padding: 16, paddingTop: 72 }}>
          <ProfileSkeleton />
        </View>
      )}
      {/* «назад» — круглой кнопкой поверх, шапки у профиля нет */}
      <Gallery items={p?.avatar_url ? [{ id: p.id, uri: absUrl(p.avatar_url) }] : []} index={photo && p?.avatar_url ? 0 : null} onClose={() => setPhoto(false)} />
      {/* абсолютное положение отступ SafeAreaView не учитывает — сверху сами отступаем на строку состояния */}
      <View style={[styles.backWrap, { top: insets.top }]} pointerEvents="box-none">
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          accessibilityLabel="Назад"
          style={({ pressed }) => [styles.back, { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="chevron-back" size={24} color={c.text} />
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 28, fontWeight: '800', marginTop: 16, textAlign: 'center' },
  info: { marginTop: 14, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12 },
  infoLabel: { fontSize: 14 },
  infoValue: { fontSize: 17, marginTop: 2, marginBottom: 2 },
  infoSep: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingTop: 10 },
  backWrap: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 16 },
  back: { width: 44, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
});
