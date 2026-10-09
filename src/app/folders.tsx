import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatAvatar, chatTitle } from '@/components/ChatRow';
import { Button, Card, Empty, Loading, Row, ScreenHeader, SectionLabel, Sheet } from '@/components/ui';
import { api } from '@/lib/api';
import { useColors } from '@/lib/theme';
import type { ChatItem, Folder } from '@/lib/types';

/** Папки чатов: создать, переименовать, удалить, состав. Вкладки папок — в списке чатов. */
export default function Folders() {
  const c = useColors();
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [menu, setMenu] = useState<Folder | null>(null);
  const [name, setName] = useState<{ folder?: Folder; value: string } | null>(null);
  const [open, setOpen] = useState<Folder | null>(null);

  const load = useCallback(() => {
    api<{ folders: Folder[] }>('/messenger/api/folders/').then((r) => setFolders(r.folders)).catch((e) => Alert.alert('Ошибка', e.message));
  }, []);
  useEffect(load, [load]);

  const saveName = () => {
    const value = name?.value.trim();
    if (!value) return;
    const req = name!.folder
      ? api(`/messenger/api/folders/${name!.folder.id}/update/`, { json: { name: value } })
      : api('/messenger/api/folders/create/', { json: { name: value } });
    setName(null);
    req.then(load).catch((e) => Alert.alert('Не сохранено', e.message));
  };

  const remove = (f: Folder) =>
    Alert.alert(`Удалить папку «${f.name}»?`, 'Чаты останутся, исчезнет только папка.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: () => api(`/messenger/api/folders/${f.id}/delete/`, { method: 'POST' }).then(load).catch(() => {}) },
    ]);

  if (!folders) return <Loading />;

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
      {!folders.length ? (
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
        <View style={styles.dim}>
          <View style={[styles.dialog, { backgroundColor: c.surface }]}>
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
          </View>
        </View>
      </Modal>

      {open ? <FolderChats folder={open} onClose={() => (setOpen(null), load())} /> : null}
    </SafeAreaView>
  );
}

function FolderChats({ folder, onClose }: { folder: Folder; onClose: () => void }) {
  const c = useColors();
  const [inside, setInside] = useState<ChatItem[] | null>(null);
  const [available, setAvailable] = useState<ChatItem[]>([]);

  const load = useCallback(() => {
    api<{ chats: ChatItem[] }>(`/messenger/api/folders/${folder.id}/chats/`).then((r) => setInside(r.chats)).catch(() => setInside([]));
    api<{ chats: ChatItem[] }>(`/messenger/api/folders/${folder.id}/available-chats/`).then((r) => setAvailable(r.chats)).catch(() => {});
  }, [folder.id]);
  useEffect(load, [load]);

  const toggle = (chat: ChatItem, add: boolean) =>
    api(`/messenger/api/folders/${folder.id}/${add ? 'add-chat' : 'remove-chat'}/`, { json: { chat_id: chat.id } })
      .then(load)
      .catch((e) => Alert.alert('Ошибка', e.message));

  const item = (ch: ChatItem, add: boolean) => (
    <Pressable key={ch.id} onPress={() => toggle(ch, add)} style={[styles.chat, { borderBottomColor: c.border }]}>
      <ChatAvatar chat={ch} size={40} />
      <Text style={{ flex: 1, color: c.text, fontWeight: '600' }} numberOfLines={1}>
        {chatTitle(ch)}
      </Text>
      <Ionicons name={add ? 'add-circle-outline' : 'remove-circle-outline'} size={24} color={add ? c.accent : c.danger} />
    </Pressable>
  );

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScreenHeader title={folder.name} onBack={onClose} />
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <SectionLabel>В папке</SectionLabel>
          <Card>{inside === null ? <Loading /> : inside.length ? inside.map((ch) => item(ch, false)) : <Text style={{ color: c.textMuted, padding: 16 }}>Пусто</Text>}</Card>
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
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 20, padding: 20 },
  input: { height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, marginBottom: 12 },
  chat: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
