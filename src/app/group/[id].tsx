import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AttachmentsTabs } from '@/components/AttachmentsTabs';
import { Avatar, Button, Card, Empty, Loading, Row, ScreenHeader, SectionLabel, Sheet, type SheetAction } from '@/components/ui';
import { UserList } from '@/components/UserPicker';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { loadChats, removeChat } from '@/lib/chats';
import { openUser } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import { socket } from '@/lib/ws';
import type { GroupMember } from '@/lib/types';

type Info = { members: GroupMember[]; current_user_role: 'creator' | 'admin' | 'member'; chat_title: string; chat_description: string };

const ROLE: Record<string, string> = { creator: 'создатель', admin: 'админ', member: '' };

export default function GroupInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const { user: me } = useAuth();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [member, setMember] = useState<GroupMember | null>(null);
  const [adding, setAdding] = useState(false);
  const [toAdd, setToAdd] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<{ title: string; description: string } | null>(null);
  const selfDestroyed = useRef(false);

  const base = '/messenger/api';
  const load = useCallback(() => {
    api<Info>(`${base}/group-members/${id}/`)
      .then((r) => setInfo({ ...r, chat_title: r.chat_title || 'Группа', chat_description: r.chat_description || '' }))
      .catch((e) => setError(e.message));
  }, [id, base]);
  useEffect(load, [load]);

  useEffect(
    () =>
      socket.subscribe((e) => {
        if (Number(e.chat_id) !== Number(id)) return;
        if (e.type === 'group_chat_destroyed') {
          if (selfDestroyed.current) return;
          Alert.alert('Группа удалена', 'Создатель удалил эту группу.');
          router.dismissTo('/');
        } else if (e.type === 'group_member_added' || e.type === 'group_member_removed' || e.type === 'group_info_updated') load();
      }),
    [id, load],
  );

  if (error)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScreenHeader title="Группа" />
        <Empty icon="people-outline" title="Группа не открылась" text={error} />
      </SafeAreaView>
    );
  if (!info) return <Loading />;

  const role = info.current_user_role;
  const canManage = role === 'creator' || role === 'admin';
  const fail = (e: any) => Alert.alert('Ошибка', e.message);

  const memberActions = (m: GroupMember): SheetAction[] => {
    const a: SheetAction[] = [{ label: 'Открыть профиль', icon: 'person-outline', onPress: () => openUser(m.id) }];
    if (m.id === me?.id) return a;
    if (role === 'creator' && m.role !== 'creator')
      a.push({
        label: m.role === 'admin' ? 'Снять админа' : 'Сделать админом',
        icon: 'shield-outline',
        onPress: () => api(`${base}/set-member-role/${id}/`, { json: { user_id: m.id, role: m.role === 'admin' ? 'member' : 'admin' } }).then(load).catch(fail),
      });
    // создатель удаляет кого угодно, админ — только обычных участников
    if ((role === 'creator' && m.role !== 'creator') || (role === 'admin' && m.role === 'member'))
      a.push({
        label: 'Удалить из группы',
        icon: 'person-remove-outline',
        danger: true,
        onPress: () => api(`${base}/remove-group-member/${id}/`, { json: { user_id: m.id } }).then(load).catch(fail),
      });
    return a;
  };

  const addMembers = async () => {
    const ids = [...toAdd];
    setAdding(false);
    setToAdd(new Set());
    for (const uid of ids) await api(`${base}/add-group-member/${id}/`, { json: { user_id: uid } }).catch(fail);
    load();
  };

  const saveInfo = () => {
    if (!edit?.title.trim()) return Alert.alert('Название', 'Название не может быть пустым.');
    api(`${base}/update-group-info/${id}/`, { json: { title: edit.title.trim(), description: edit.description.trim() } })
      .then(() => {
        setEdit(null);
        load();
        loadChats();
      })
      .catch(fail);
  };

  const leave = () =>
    Alert.alert('Выйти из группы?', role === 'creator' ? 'Создатель может выйти, только если он в группе один.' : undefined, [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Выйти',
        style: 'destructive',
        onPress: () =>
          api(`${base}/leave-group/${id}/`, { method: 'POST' })
            .then(() => {
              removeChat(Number(id));
              router.dismissTo('/');
            })
            .catch(fail),
      },
    ]);

  const destroy = () =>
    Alert.alert('Удалить группу у всех?', 'Группа и переписка исчезнут у всех участников. Это нельзя отменить.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () =>
          api(`${base}/destroy-group-for-everyone/${id}/`, { method: 'POST' })
            .then(() => {
              selfDestroyed.current = true;
              removeChat(Number(id));
              router.dismissTo('/');
            })
            .catch(fail),
      },
    ]);

  const sorted = [...info.members].sort((a, b) => {
    const w = { creator: 0, admin: 1, member: 2 };
    return w[a.role] - w[b.role] || a.name.localeCompare(b.name, 'ru');
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Группа"
        right={
          canManage ? (
            <Pressable onPress={() => setEdit({ title: info.chat_title, description: info.chat_description || '' })} hitSlop={10}>
              <Text style={{ color: c.accent, fontWeight: '600' }}>Изменить</Text>
            </Pressable>
          ) : null
        }
      />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={{ alignItems: 'center' }}>
          <Avatar size={96} letter={info.chat_title[0]} seed={Number(id)} />
          <Text style={[styles.name, { color: c.text }]}>{info.chat_title}</Text>
          <Text style={{ color: c.textMuted, marginTop: 4 }}>{info.members.length} участников</Text>
          {info.chat_description ? <Text style={{ color: c.text, marginTop: 10, textAlign: 'center' }}>{info.chat_description}</Text> : null}
        </View>

        <SectionLabel>Участники</SectionLabel>
        <Card>
          {canManage ? <Row icon="person-add-outline" label="Добавить участников" onPress={() => setAdding(true)} /> : null}
          {sorted.map((m) => (
            <Pressable key={m.id} onPress={() => setMember(m)} style={[styles.member, { borderBottomColor: c.border }]}>
              <Avatar size={40} url={m.avatar_url} letter={m.avatar_letter} online={m.is_online} seed={m.id} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }} numberOfLines={1}>
                  {m.name}
                  {m.id === me?.id ? ' (вы)' : ''}
                </Text>
                <Text style={{ color: m.is_online ? c.accent : c.textMuted, fontSize: 12 }} numberOfLines={1}>
                  {m.last_seen_text}
                </Text>
              </View>
              {ROLE[m.role] ? <Text style={{ color: c.accent, fontSize: 12 }}>{ROLE[m.role]}</Text> : null}
            </Pressable>
          ))}
        </Card>

        <SectionLabel>Вложения</SectionLabel>
        <AttachmentsTabs path={`${base}/group-chat-attachments/${id}/`} />

        <View style={{ marginTop: 24, gap: 10 }}>
          <Button title="Выйти из группы" kind="danger" onPress={leave} />
          {role === 'creator' ? <Button title="Удалить группу у всех" kind="danger" onPress={destroy} /> : null}
        </View>
      </ScrollView>

      <Sheet visible={!!member} onClose={() => setMember(null)} title={member?.name} actions={member ? memberActions(member) : []} />

      <Modal visible={adding} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setAdding(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScreenHeader title="Добавить участников" onBack={() => setAdding(false)} />
          <UserList
            selected={toAdd}
            exclude={new Set(info.members.map((m) => m.id))}
            onToggle={(u) =>
              setToAdd((s) => {
                const n = new Set(s);
                n.has(u.id) ? n.delete(u.id) : n.add(u.id);
                return n;
              })
            }
          />
          <View style={{ padding: 16 }}>
            <Button title={`Добавить${toAdd.size ? ` (${toAdd.size})` : ''}`} disabled={!toAdd.size} onPress={addMembers} />
          </View>
        </SafeAreaView>
      </Modal>

      <Modal visible={!!edit} transparent animationType="fade" onRequestClose={() => setEdit(null)}>
        <View style={styles.dim}>
          <View style={[styles.dialog, { backgroundColor: c.surface }]}>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 12 }}>Группа</Text>
            <TextInput
              value={edit?.title}
              onChangeText={(t) => setEdit((e) => e && { ...e, title: t })}
              placeholder="Название"
              placeholderTextColor={c.textMuted}
              style={[styles.input, { backgroundColor: c.surface2, color: c.text }]}
            />
            <TextInput
              value={edit?.description}
              onChangeText={(t) => setEdit((e) => e && { ...e, description: t })}
              placeholder="Описание"
              placeholderTextColor={c.textMuted}
              multiline
              style={[styles.input, { backgroundColor: c.surface2, color: c.text, height: 90, textAlignVertical: 'top', paddingTop: 12 }]}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Button title="Отмена" kind="secondary" onPress={() => setEdit(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title="Сохранить" onPress={saveInfo} />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 20, padding: 20 },
  input: { height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, marginBottom: 12 },
});
