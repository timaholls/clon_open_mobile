import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ScreenHeader } from '@/components/ui';
import { UserList } from '@/components/UserPicker';
import { api } from '@/lib/api';
import { loadChats } from '@/lib/chats';
import { useColors } from '@/lib/theme';

export default function NewGroup() {
  const c = useColors();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const create = async () => {
    if (!title.trim()) return Alert.alert('Название группы', 'Введите название.');
    if (!selected.size) return Alert.alert('Участники', 'Выберите хотя бы одного участника.');
    setBusy(true);
    try {
      const r = await api('/messenger/api/create-group/', { json: { title: title.trim(), description: description.trim(), participants: [...selected] } });
      loadChats();
      router.replace({ pathname: '/chat/[id]', params: { id: String(r.chat.id) } });
    } catch (e: any) {
      Alert.alert('Группа не создана', e.message);
    } finally {
      setBusy(false);
    }
  };

  const input = [styles.input, { backgroundColor: c.surface, borderColor: c.border, color: c.text }];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Новая группа" />
      <View style={{ paddingHorizontal: 16 }}>
        <TextInput style={input} value={title} onChangeText={setTitle} placeholder="Название группы" placeholderTextColor={c.textMuted} maxLength={100} />
        <TextInput style={input} value={description} onChangeText={setDescription} placeholder="Описание (необязательно)" placeholderTextColor={c.textMuted} />
        <Text style={{ color: c.textMuted, marginBottom: 8 }}>Участники{selected.size ? ` · ${selected.size}` : ''}</Text>
      </View>
      <UserList selected={selected} onToggle={(u) => toggle(u.id)} />
      <View style={{ padding: 16 }}>
        <Button title="Создать группу" onPress={create} loading={busy} disabled={!title.trim() || !selected.size} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  input: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 16, marginBottom: 10 },
});
