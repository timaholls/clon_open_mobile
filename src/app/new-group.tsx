import { router, useNavigation } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ScreenHeader } from '@/components/ui';
import { UserList } from '@/components/UserPicker';
import { api } from '@/lib/api';
import { loadChats } from '@/lib/chats';
import { useColors } from '@/lib/theme';
import type { UserShort } from '@/lib/types';

export default function NewGroup() {
  const c = useColors();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const navigation = useNavigation();

  // постоянная ссылка: ввод названия не перерисовывает список сотрудников (UserList — memo)
  const toggle = useCallback(
    (u: UserShort) =>
      setSelected((s) => {
        const n = new Set(s);
        n.has(u.id) ? n.delete(u.id) : n.add(u.id);
        return n;
      }),
    [],
  );

  const create = async () => {
    if (!title.trim()) return Alert.alert('Название группы', 'Введите название.');
    if (!selected.size) return Alert.alert('Участники', 'Выберите хотя бы одного участника.');
    setBusy(true);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      const r = await api('/messenger/api/create-group/', { json: { title: title.trim(), description: description.trim(), participants: [...selected] } });
      loadChats();
      // пока ждали ответа, окно могли закрыть — тогда replace заменил бы сами вкладки
      if (navigation.isFocused()) router.replace({ pathname: '/chat/[id]', params: { id: String(r.chat.id) } });
    })().catch((e: any) => {
      Alert.alert('Группа не создана', e.message);
    }).finally(() => {
      setBusy(false);
    });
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
      <UserList selected={selected} onToggle={toggle} />
      <View style={{ padding: 16 }}>
        <Button title="Создать группу" onPress={create} loading={busy} disabled={!title.trim() || !selected.size} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  input: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 16, marginBottom: 10 },
});
