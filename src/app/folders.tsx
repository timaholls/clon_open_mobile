import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatAvatar, chatTitle } from '@/components/ChatRow';
import { Bone, RowsSkeleton, Skeleton } from '@/components/Skeleton';
import { Button, Card, Empty, ErrorState, Row, ScreenHeader, SectionLabel, Sheet, DIALOG_IN } from '@/components/ui';
import Animated from 'react-native-reanimated';
import { api } from '@/lib/api';
import { useCached } from '@/lib/cache';
import { useColors } from '@/lib/theme';
import type { ChatItem, Folder } from '@/lib/types';

/** Папки чатов: создать, переименовать, удалить, состав. Вкладки папок — в списке чатов. */
export default function Folders() {
  const c = useColors();
  // тот же ключ и тот же вид данных, что у вкладок папок в списке чатов: правка здесь сразу видна там
  const { data: folders, error, reload } = useCached(
    'folders',
    () => api<{ folders: Folder[] }>('/messenger/api/folders/').then((r) => r.folders),
    true,
  );
  const [menu, setMenu] = useState<Folder | null>(null);
  const [name, setName] = useState<{ folder?: Folder; value: string } | null>(null);
  const [open, setOpen] = useState<Folder | null>(null);

  const saveName = () => {
    const value = name?.value.trim();
    if (!value) return;
    const req = name!.folder
      ? api(`/messenger/api/folders/${name!.folder.id}/update/`, { json: { name: value } })
      : api('/messenger/api/folders/create/', { json: { name: value } });
    setName(null);
    req.then(reload).catch((e) => Alert.alert('Не сохранено', e.message));
  };

  const remove = (f: Folder) =>
    Alert.alert(`Удалить папку «${f.name}»?`, 'Чаты останутся, исчезнет только папка.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () =>
          api(`/messenger/api/folders/${f.id}/delete/`, { method: 'POST' })
            .then(reload)
            .catch((e) => Alert.alert('Не удалено', e.message)),
      },
    ]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Папки чатов"
        right={
          <Pressable onPress={() => setName({ value: '' })} hitSlop={10} accessibilityLabel="Новая папка">
            <Ionicons name="add" size={28} color={c.accent} />
          </Pressable>
        }
      />
      {!folders ? (
        error ? (
          <ErrorState text={error} onRetry={reload} />
        ) : (
          <View style={{ padding: 16 }}>
            {/* строки Row: иконка 20 и название, высота как у настоящих */}
            <Skeleton>
              <Card>
                {(['46%', '62%', '38%'] as const).map((w) => (
                  <View key={w} style={[styles.rowSkel, { borderBottomColor: c.border }]}>
                    <Bone w={20} h={20} />
                    <Bone w={w} h={16} />
                  </View>
                ))}
              </Card>
            </Skeleton>
          </View>
        )
      ) : !folders.length ? (
        <Empty icon="folder-open-outline" title="Папок пока нет" text="Сгруппируйте чаты по проектам или отделам — папки появятся вкладками в списке чатов.">
          <View style={{ marginTop: 16, alignSelf: 'stretch' }}>
            <Button title="Создать папку" onPress={() => setName({ value: '' })} />
          </View>
        </Empty>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <Card>
            {folders.map((f) => (
              <Row key={f.id} icon="folder-outline" label={f.name} value={String(f.chat_count)} onPress={() => setMenu(f)} />
            ))}
          </Card>
        </ScrollView>
      )}

      <Sheet
        visible={!!menu}
        onClose={() => setMenu(null)}
        title={menu?.name}
        actions={
          menu
            ? [
                { label: 'Чаты в папке', icon: 'chatbubbles-outline', onPress: () => setOpen(menu) },
                { label: 'Переименовать', icon: 'create-outline', onPress: () => setName({ folder: menu, value: menu.name }) },
                { label: 'Удалить папку', icon: 'trash-outline', danger: true, onPress: () => remove(menu) },
              ]
            : []
        }
      />

      <Modal visible={!!name} transparent animationType="fade" onRequestClose={() => setName(null)}>
        {/* обёртка на весь экран: поднимает диалог над клавиатурой, отступы — у внутреннего center */}
        <KeyboardAvoidingView behavior="padding" style={styles.dim}>
          <View style={styles.center}>
            <Animated.View entering={DIALOG_IN} style={[styles.dialog, { backgroundColor: c.surface }]}>
              <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 12 }}>{name?.folder ? 'Переименовать папку' : 'Новая папка'}</Text>
              <TextInput
                autoFocus
                value={name?.value}
                onChangeText={(v) => setName((n) => n && { ...n, value: v })}
                placeholder="Название"
                placeholderTextColor={c.textMuted}
                onSubmitEditing={saveName}
                style={[styles.input, { backgroundColor: c.surface2, color: c.text }]}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Button title="Отмена" kind="secondary" onPress={() => setName(null)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title="Сохранить" onPress={saveName} disabled={!name?.value.trim()} />
                </View>
              </View>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {open ? <FolderChats folder={open} onClose={() => (setOpen(null), reload())} /> : null}
    </SafeAreaView>
  );
}

function FolderChats({ folder, onClose }: { folder: Folder; onClose: () => void }) {
  const c = useColors();
  const [inside, setInside] = useState<ChatItem[]>();
  const [error, setError] = useState('');
  const [available, setAvailable] = useState<ChatItem[]>([]);
  // чаты, по которым идёт запрос: второе нажатие слало повторный add-chat → «Чат уже в этой папке»
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());

  const load = useCallback(
    () =>
      Promise.all([
        api<{ chats: ChatItem[] }>(`/messenger/api/folders/${folder.id}/chats/`)
          .then((r) => {
            setError('');
            setInside(r.chats);
          })
          .catch((e) => setError(e.message)),
        api<{ chats: ChatItem[] }>(`/messenger/api/folders/${folder.id}/available-chats/`).then((r) => setAvailable(r.chats)).catch(() => {}),
      ]),
    [folder.id],
  );
  useEffect(() => {
    load();
  }, [load]);

  const toggle = (chat: ChatItem, add: boolean) => {
    setPending((p) => new Set(p).add(chat.id));
    api(`/messenger/api/folders/${folder.id}/${add ? 'add-chat' : 'remove-chat'}/`, { json: { chat_id: chat.id } })
      .then(load) // строка заблокирована, пока списки не перечитаны: иначе она ещё в старом разделе
      .catch((e) => Alert.alert('Ошибка', e.message))
      .finally(() =>
        setPending((p) => {
          const n = new Set(p);
          n.delete(chat.id);
          return n;
        }),
      );
  };

  const item = (ch: ChatItem, add: boolean) => (
    <Pressable
      key={ch.id}
      onPress={() => toggle(ch, add)}
      disabled={pending.has(ch.id)}
      unstable_pressDelay={100}
      style={({ pressed }) => [styles.chat, { borderBottomColor: c.border }, pressed && { opacity: 0.7 }, pending.has(ch.id) && { opacity: 0.4 }]}
    >
      <ChatAvatar chat={ch} size={40} />
      <Text style={{ flex: 1, color: c.text, fontWeight: '600' }} numberOfLines={1}>
        {chatTitle(ch)}
      </Text>
      <Ionicons name={add ? 'add-circle-outline' : 'remove-circle-outline'} size={24} color={add ? c.accent : c.danger} />
    </Pressable>
  );

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScreenHeader title={folder.name} onBack={onClose} />
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <SectionLabel>В папке</SectionLabel>
          <Card>
            {!inside ? (
              error ? (
                <ErrorState text={error} onRetry={load} />
              ) : (
                <RowsSkeleton count={3} avatar={40} rowStyle={styles.chat} />
              )
            ) : inside.length ? (
              inside.map((ch) => item(ch, false))
            ) : (
              <Text style={{ color: c.textMuted, padding: 16, fontSize: 15 }}>В папке пока нет чатов — добавьте их из списка ниже.</Text>
            )}
          </Card>
          {available.length ? (
            <>
              <SectionLabel>Добавить</SectionLabel>
              <Card>{available.map((ch) => item(ch, true))}</Card>
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  center: { flex: 1, justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 28, borderCurve: 'continuous', padding: 20, boxShadow: '0 16px 40px rgba(0, 0, 0, 0.3)' },
  input: { height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, marginBottom: 12 },
  chat: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  rowSkel: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
