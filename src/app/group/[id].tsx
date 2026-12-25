import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AttachmentsTabs } from '@/components/AttachmentsTabs';
import { ChatQuickActions } from '@/components/ChatQuickActions';
import { Gallery } from '@/components/media';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Bone, RowsSkeleton, Skeleton } from '@/components/Skeleton';
import { Avatar, Button, Card, ErrorState, Row, ScreenHeader, SectionLabel, Sheet, type SheetAction, AVATAR_IN, DIALOG_IN } from '@/components/ui';
import Animated from 'react-native-reanimated';
import { UserList } from '@/components/UserPicker';
import { absUrl, api, formFile } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cacheScope, getCached, readCached, setCached } from '@/lib/cache';
import { startCall } from '@/lib/calls';
import { getChat, loadChats, removeChat } from '@/lib/chats';
import { membersLabel } from '@/lib/format';
import { openUser } from '@/lib/nav';
import { useColors } from '@/lib/theme';
import { socket } from '@/lib/ws';
import type { GroupMember } from '@/lib/types';

type Info = {
  members: GroupMember[];
  current_user_role: 'creator' | 'admin' | 'member';
  chat_title: string;
  chat_description: string;
  // ниже — новее: на старом сервере может не быть
  chat_avatar_url?: string;
  chat_avatar_thumb_url?: string;
  my_auto_delete_after?: string;
  creator_auto_delete_after?: string;
  group_auto_delete_for_all?: boolean;
  can_manage_group_auto_delete_for_all?: boolean;
};

const AUTO_DELETE = [
  { key: 'never', label: 'Никогда' },
  { key: '1d', label: '1 день' },
  { key: '7d', label: '7 дней' },
  { key: '14d', label: '14 дней' },
  { key: '30d', label: '30 дней' },
];

/** Участников за раз: «Показать ещё» добавляет столько же. */
const MEMBERS_PAGE = 30;
const ROLE: Record<string, string> = { creator: 'создатель', admin: 'админ', member: '' };

export default function GroupInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const { user: me } = useAuth();
  // из кэша — экран открывается сразу, свежие данные догружаются молча
  const [info, setInfo] = useState<Info | null>(() => getCached<Info>(`group_${id}`) ?? null);
  // пока данных нет — название из списка чатов
  const [listChat] = useState(() => getChat(Number(id)));
  const [error, setError] = useState('');
  const [member, setMember] = useState<GroupMember | null>(null);
  const [adding, setAdding] = useState(false);
  const [toAdd, setToAdd] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<{ title: string; description: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [membersShown, setMembersShown] = useState(MEMBERS_PAGE);
  const [avatarMenu, setAvatarMenu] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [invite, setInvite] = useState('');
  const [autoMenu, setAutoMenu] = useState(false);
  const selfDestroyed = useRef(false);
  const memberIds = useMemo(() => new Set(info?.members.map((m) => m.id)), [info]);

  const base = '/messenger/api';
  const load = useCallback(() => {
    const sc = cacheScope();
    api<Info>(`${base}/group-members/${id}/`)
      .then((r) => {
        const v = { ...r, chat_title: r.chat_title || 'Группа', chat_description: r.chat_description || '' };
        if (sc !== cacheScope()) return; // пока шёл запрос, сменился пользователь
        setCached(`group_${id}`, v);
        setError('');
        setInfo(v);
      })
      .catch((e) => setError(e.message));
  }, [id, base]);
  useEffect(load, [load]);
  // в памяти нет — снимок с диска (открытие без сети); ответ сети, если пришёл раньше, не затираем
  useEffect(() => {
    if (getCached(`group_${id}`)) return;
    let live = true;
    const sc = cacheScope();
    readCached<Info>(`group_${id}`).then((v) => {
      if (live && v && sc === cacheScope()) setInfo((i) => i ?? v);
    });
    return () => {
      live = false;
    };
  }, [id]);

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

  // ошибка фонового обновления не прячет уже загруженное
  if (error && !info)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScreenHeader title="Группа" />
        <ErrorState text={error} onRetry={load} />
      </SafeAreaView>
    );

  const role = info?.current_user_role;
  const title = info?.chat_title ?? listChat?.title;
  const canManage = role === 'creator' || role === 'admin';
  const fail = (e: any) => Alert.alert('Ошибка', e.message);
  // снимок списка — только пока нет info: иначе после «Удалить фото» ('' с сервера) вернулась бы старая
  const avatarUrl = info ? (info.chat_avatar_url ?? listChat?.avatar_url) : listChat?.avatar_url;
  const avatarThumb = info ? (info.chat_avatar_thumb_url ?? listChat?.avatar_thumb_url) : listChat?.avatar_thumb_url;
  // при «удалять у всех» срок создателя — общий срок группы, у остальных — свой (не позже его)
  const autoKey = (info?.can_manage_group_auto_delete_for_all && info.group_auto_delete_for_all ? info.creator_auto_delete_after : info?.my_auto_delete_after) || 'never';
  const autoLabel = AUTO_DELETE.find((o) => o.key === autoKey)?.label ?? 'Никогда';

  const postAvatar = (form: FormData) =>
    api<{ avatar_url: string; avatar_thumb_url: string }>(`${base}/group-avatar/${id}/`, { form })
      .then((r) => {
        setInfo((v) => v && { ...v, chat_avatar_url: r.avatar_url || '', chat_avatar_thumb_url: r.avatar_thumb_url || '' });
        loadChats(); // картинка группы и в списке чатов
      })
      .catch(fail);

  const pickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Нет доступа', 'Разрешите доступ к фото в настройках.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (r.canceled) return;
    const a = r.assets[0];
    const form = new FormData();
    // имя с .jpg: сервер смотрит на расширение, а на iOS исходное бывает .HEIC при JPEG внутри
    form.append('avatar', await formFile(a.uri, `group_${id}.jpg`, a.mimeType || 'image/jpeg'));
    postAvatar(form);
  };

  const removeAvatar = () => {
    const form = new FormData();
    form.append('action', 'remove');
    postAvatar(form);
  };

  const openInvite = () =>
    // на сервере @require_POST: GET давал 405
    api<{ url: string }>(`${base}/group-invite-link/${id}/`, { method: 'POST' })
      .then((r) => (r?.url ? setInvite(r.url) : Alert.alert('Ошибка', 'Сервер не вернул ссылку')))
      .catch(fail);

  const setAutoDelete = (key: string, forAll?: boolean) =>
    api(`${base}/chat/${id}/auto-delete/`, { json: { auto_delete_after: key, ...(forAll !== undefined ? { group_auto_delete_for_all: forAll } : {}) } })
      .then(load)
      .catch(fail);

  const memberActions = (m: GroupMember): SheetAction[] => {
    // себя — в свой профиль: user/[id] для себя показывает «Избранное»
    const a: SheetAction[] = [
      { label: 'Открыть профиль', icon: 'person-outline', onPress: () => (m.id === me?.id ? router.navigate('/profile') : openUser(m.id)) },
    ];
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
    if (saving) return;
    if (!edit?.title.trim()) return Alert.alert('Название', 'Название не может быть пустым.');
    setSaving(true);
    api(`${base}/update-group-info/${id}/`, { json: { title: edit.title.trim(), description: edit.description.trim() } })
      .then(() => {
        setEdit(null);
        load();
        loadChats();
      })
      .catch(fail)
      .finally(() => setSaving(false));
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
        onPress: () => {
          // до запроса: сервер шлёт group_chat_destroyed и создателю, и сокет обычно опережает ответ
          selfDestroyed.current = true;
          api(`${base}/destroy-group-for-everyone/${id}/`, { method: 'POST' })
            .then(() => {
              removeChat(Number(id));
              router.dismissTo('/');
            })
            .catch((e) => {
              selfDestroyed.current = false;
              fail(e);
            });
        },
      },
    ]);

  const sorted = [...(info?.members ?? [])].sort((a, b) => {
    const w = { creator: 0, admin: 1, member: 2 };
    return w[a.role] - w[b.role] || a.name.localeCompare(b.name, 'ru');
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Группа"
        right={
          info && canManage ? (
            <Pressable onPress={() => setEdit({ title: info.chat_title, description: info.chat_description || '' })} hitSlop={10}>
              <Text style={{ color: c.accent, fontWeight: '600' }}>Изменить</Text>
            </Pressable>
          ) : null
        }
      />
      <OfflineBanner />
      {/* экран целиком — список вложений, всё о группе — его шапка (виртуализация сетки медиа) */}
      <AttachmentsTabs
        path={`${base}/group-chat-attachments/${id}/`}
        header={
          <>
            {title ? (
              <View style={{ alignItems: 'center' }}>
                {/* создатель и админ — меню (открыть, сменить, удалить); остальные — сразу фото на весь экран */}
                <Animated.View entering={AVATAR_IN}>
                <Pressable
                  onPress={canManage ? () => setAvatarMenu(true) : avatarUrl ? () => setPhoto(true) : undefined}
                  disabled={!canManage && !avatarUrl}
                  accessibilityLabel="Фото группы"
                >
                  <Avatar size={96} url={avatarUrl} thumb={avatarThumb} letter={title[0]} seed={Number(id)} />
                  {canManage ? (
                    <View style={[styles.cam, { backgroundColor: c.accentFill, borderColor: c.bg }]}>
                      <Ionicons name="camera" size={16} color="#fff" />
                    </View>
                  ) : null}
                </Pressable>
                </Animated.View>
                <Text style={[styles.name, { color: c.text }]}>{title}</Text>
                {info ? (
                  <Text style={{ color: c.textMuted, marginTop: 4 }}>{membersLabel(info.members.length)}</Text>
                ) : (
                  // место под «N участников» — без сдвига, когда придут данные
                  <Skeleton>
                    <Bone w={90} h={14} style={{ marginTop: 7 }} />
                  </Skeleton>
                )}
                {info?.chat_description ? <Text style={{ color: c.text, marginTop: 10, textAlign: 'center' }}>{info.chat_description}</Text> : null}
                {/* как в профиле: звонок всем участникам (аудио — видео включат в звонке), звук, поиск, ещё */}
                <View style={{ alignSelf: 'stretch' }}>
                  <ChatQuickActions chatId={Number(id)} isGroup onCall={() => startCall({ chat_id: Number(id) }, false, { name: title })} />
                </View>
              </View>
            ) : null}

            {info ? (
              <>
                <SectionLabel>Настройки</SectionLabel>
                <Card>
                  {canManage ? <Row icon="link-outline" label="Ссылка-приглашение" onPress={openInvite} /> : null}
                  <Row icon="timer-outline" label="Автоудаление сообщений" value={autoLabel} onPress={() => setAutoMenu(true)} />
                  {info.can_manage_group_auto_delete_for_all ? (
                    <Row
                      icon="people-outline"
                      label="Удалять у всех"
                      right={
                        <Switch
                          value={!!info.group_auto_delete_for_all}
                          onValueChange={(v) => setAutoDelete(autoKey, v)}
                          trackColor={{ true: c.accentFill }}
                        />
                      }
                    />
                  ) : null}
                </Card>
              </>
            ) : null}

            <SectionLabel>Участники</SectionLabel>
            <Card>
              {canManage ? <Row icon="person-add-outline" label="Добавить участников" onPress={() => setAdding(true)} /> : null}
              {!info ? <RowsSkeleton count={5} avatar={40} rowStyle={styles.member} /> : null}
              {/* порциями: в группе на сотни человек все строки разом открывали экран с задержкой */}
              {sorted.slice(0, membersShown).map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => setMember(m)}
                  unstable_pressDelay={100}
                  style={({ pressed }) => [styles.member, { borderBottomColor: c.border }, pressed && { opacity: 0.7 }]}
                >
                  <Avatar size={40} url={m.avatar_url} thumb={m.avatar_thumb_url} letter={m.avatar_letter} online={m.is_online} seed={m.id} />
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
              {sorted.length > membersShown ? (
                <Row icon="chevron-down-outline" label={`Показать ещё (${sorted.length - membersShown})`} onPress={() => setMembersShown((n) => n + MEMBERS_PAGE)} />
              ) : null}
            </Card>

            <SectionLabel>Вложения</SectionLabel>
          </>
        }
        footer={
          info ? (
            <View style={{ marginTop: 24, gap: 10 }}>
              <Button title="Выйти из группы" kind="danger" onPress={leave} />
              {role === 'creator' ? <Button title="Удалить группу у всех" kind="danger" onPress={destroy} /> : null}
            </View>
          ) : null
        }
      />

      <Gallery items={avatarUrl ? [{ id: Number(id), uri: absUrl(avatarUrl), thumb: absUrl(avatarThumb) || null }] : []} index={photo && avatarUrl ? 0 : null} onClose={() => setPhoto(false)} />
      <Sheet
        visible={avatarMenu}
        onClose={() => setAvatarMenu(false)}
        title="Фото группы"
        actions={[
          ...(avatarUrl ? [{ label: 'Открыть фото', icon: 'expand-outline' as const, onPress: () => setPhoto(true) }] : []),
          { label: 'Выбрать фото', icon: 'image-outline', onPress: pickAvatar },
          ...(avatarUrl ? [{ label: 'Удалить фото', icon: 'trash-outline' as const, danger: true, onPress: removeAvatar }] : []),
        ]}
      />

      <Sheet
        visible={!!invite}
        onClose={() => setInvite('')}
        title="Ссылка-приглашение"
        actions={[
          { label: 'Скопировать', icon: 'copy-outline', onPress: () => Clipboard.setStringAsync(invite).catch(() => {}) },
          { label: 'Поделиться', icon: 'share-outline', onPress: () => Share.share({ message: invite }).catch(() => {}) },
        ]}
      >
        <Text style={{ color: c.textMuted, marginBottom: 8 }} selectable>
          {invite}
        </Text>
      </Sheet>

      <Sheet
        visible={autoMenu}
        onClose={() => setAutoMenu(false)}
        title="Автоудаление сообщений"
        actions={AUTO_DELETE.map((o) => ({
          label: o.key === autoKey ? `${o.label} ✓` : o.label,
          icon: 'timer-outline' as const,
          onPress: () => setAutoDelete(o.key),
        }))}
      />

      <Sheet visible={!!member} onClose={() => setMember(null)} title={member?.name} actions={member ? memberActions(member) : []} />

      <Modal visible={adding} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal onRequestClose={() => setAdding(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScreenHeader title="Добавить участников" onBack={() => setAdding(false)} />
          <UserList
            selected={toAdd}
            exclude={memberIds}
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
        {/* обёртка на весь экран: поднимает диалог над клавиатурой, отступы — у внутреннего center */}
        <KeyboardAvoidingView behavior="padding" style={styles.dim}>
          <View style={styles.center}>
            <Animated.View entering={DIALOG_IN} style={[styles.dialog, { backgroundColor: c.surface }]}>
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
                  <Button title="Сохранить" onPress={saveInfo} loading={saving} />
                </View>
              </View>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  cam: { position: 'absolute', right: 0, bottom: 0, width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  center: { flex: 1, justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 28, borderCurve: 'continuous', padding: 20, boxShadow: '0 16px 40px rgba(0, 0, 0, 0.3)' },
  input: { height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, marginBottom: 12 },
});
