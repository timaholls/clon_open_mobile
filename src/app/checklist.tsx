import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Press, RowPress } from '@/components/Press';
import { Avatar, Button, ErrorState, Loading, ScreenHeader, Sheet } from '@/components/ui';
import { api } from '@/lib/api';
import { createChecklist, dueLabel, fetchChecklist, itemsChanged, parseDue, updateChecklist, type ChecklistDraft, type ChecklistItem } from '@/lib/checklists';
import { success } from '@/lib/haptics';
import { useStableCallback } from '@/lib/hooks';
import { useColors } from '@/lib/theme';
import type { GroupMember } from '@/lib/types';

type Line = { key: number; id?: number; task: string; description: string; due: string; assignee: number | null };
let lastKey = 0;
const emptyLine = (): Line => ({ key: ++lastKey, task: '', description: '', due: '', assignee: null });

const lineOf = (it: ChecklistItem): Line => ({ key: ++lastKey, id: it.id, task: it.task, description: it.description, due: dueLabel(it.due_date), assignee: it.assignee_id });

/** Новый чек-лист группы (chat) или правка (chat + id) — создатель и администраторы группы. */
export default function ChecklistScreen() {
  const c = useColors();
  const p = useLocalSearchParams<{ chat: string; id?: string }>();
  const chatId = Number(p.chat);
  const editId = p.id ? Number(p.id) : 0;
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()]);
  /** пункты, какими пришли с сервера */
  const [before, setBefore] = useState<ChecklistItem[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [ready, setReady] = useState(!editId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** кому выбираем ответственного: ключ пункта или весь чек-лист (0) */
  const [picking, setPicking] = useState<number | null>(null);

  useEffect(() => {
    api<{ members: GroupMember[] }>(`/messenger/api/group-members/${chatId}/`)
      .then((r) => setMembers(r.members))
      .catch(() => {}); // без списка — просто без ответственных
  }, [chatId]);
  const load = useStableCallback(() => {
    fetchChecklist(editId)
      .then((cl) => {
        setTitle(cl.title);
        setAssignee(cl.assignee_id);
        setLines(cl.items.map(lineOf));
        setBefore(cl.items);
        setReady(true);
      })
      .catch((e: any) => setError(e.message));
  });
  useEffect(() => {
    if (editId) load();
  }, [editId, load]);

  const patch = (key: number, x: Partial<Line>) => setLines((l) => l.map((v) => (v.key === key ? { ...v, ...x } : v)));
  const nameOf = (id: number | null) => members.find((m) => m.id === id)?.name;
  const filled = lines.filter((l) => l.task.trim());

  const send = async (draft: ChecklistDraft, withItems: boolean) => {
    setBusy(true);
    await (editId ? updateChecklist(editId, withItems ? draft : { title: draft.title, assignee_id: draft.assignee_id }) : createChecklist(chatId, draft))
      .then(() => {
        success();
        router.back(); // карточку в переписке обновит событие сокета
      })
      .catch((e: any) => Alert.alert('Чек-лист не сохранён', e.message))
      .finally(() => setBusy(false));
  };
  const save = () => {
    const bad = filled.find((l) => l.due.trim() && !parseDue(l.due));
    if (bad) return Alert.alert('Срок', `«${bad.task.trim()}»: введите дату в виде 24.10 или 24.10.2027.`);
    const draft: ChecklistDraft = {
      title: title.trim() || 'Чек-лист',
      assignee_id: assignee,
      items: filled.map((l) => ({ id: l.id, task: l.task.trim(), description: l.description.trim(), due_date: parseDue(l.due), assignee_id: l.assignee })),
    };
    const withItems = !editId || itemsChanged(before, draft.items);
    // правку пунктов сервер сохраняет, создавая их заново: прежние отметки пропадают
    if (!withItems || !before.some((i) => i.is_done)) return void send(draft, withItems);
    Alert.alert('Сохранить изменения?', 'Вы изменили пункты — отметки о выполнении сбросятся.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Сохранить', onPress: () => void send(draft, true) },
    ]);
  };

  const input = { backgroundColor: c.surface2, color: c.text };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title={editId ? 'Чек-лист' : 'Новый чек-лист'} />
      {!ready ? (
        error ? (
          <ErrorState text={error} onRetry={() => (setError(''), load())} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
            <TextInput style={[styles.title, { backgroundColor: c.surface, color: c.text }]} value={title} onChangeText={setTitle} placeholder="Название" placeholderTextColor={c.textMuted} maxLength={255} />
            <Press scaleTo={0.98} onPress={() => setPicking(0)} style={[styles.who, { backgroundColor: c.surface }]} accessibilityRole="button">
              <Ionicons name="person-outline" size={19} color={c.accent} />
              <Text style={{ flex: 1, color: assignee ? c.text : c.textMuted, fontSize: 15 }}>{nameOf(assignee) ?? 'Ответственный за весь чек-лист'}</Text>
            </Press>
            {lines.map((l, i) => (
              <Animated.View key={l.key} entering={FadeInDown.duration(180)} exiting={FadeOut.duration(120)} layout={LinearTransition.duration(180)} style={[styles.line, { backgroundColor: c.surface }]}>
                <View style={styles.lineTop}>
                  <Text style={{ color: c.textMuted, fontWeight: '700', width: 22 }}>{i + 1}</Text>
                  <TextInput style={[styles.input, input, { flex: 1 }]} value={l.task} onChangeText={(task) => patch(l.key, { task })} placeholder="Что сделать" placeholderTextColor={c.textMuted} maxLength={512} multiline />
                  {lines.length > 1 ? (
                    <Press onPress={() => setLines((x) => x.filter((v) => v.key !== l.key))} hitSlop={8} accessibilityLabel={`Убрать пункт ${i + 1}`}>
                      <Ionicons name="close-circle" size={22} color={c.textMuted} />
                    </Press>
                  ) : null}
                </View>
                <TextInput style={[styles.input, input]} value={l.description} onChangeText={(description) => patch(l.key, { description })} placeholder="Подробности (не обязательно)" placeholderTextColor={c.textMuted} maxLength={4000} multiline />
                <View style={styles.lineTop}>
                  <TextInput style={[styles.input, input, { width: 116 }]} value={l.due} onChangeText={(due) => patch(l.key, { due })} placeholder="Срок: 24.10" placeholderTextColor={c.textMuted} keyboardType="numbers-and-punctuation" maxLength={10} />
                  <Press scaleTo={0.97} onPress={() => setPicking(l.key)} style={[styles.input, styles.pick, input]} accessibilityRole="button">
                    <Ionicons name="person-outline" size={16} color={c.accent} />
                    <Text style={{ flex: 1, color: l.assignee ? c.text : c.textMuted, fontSize: 15 }} numberOfLines={1}>
                      {nameOf(l.assignee) ?? 'Ответственный'}
                    </Text>
                  </Press>
                </View>
              </Animated.View>
            ))}
            <Press onPress={() => setLines((l) => [...l, emptyLine()])} style={styles.add} accessibilityRole="button">
              <Ionicons name="add-circle" size={24} color={c.accent} />
              <Text style={{ color: c.accent, fontSize: 16, fontWeight: '600' }}>Добавить пункт</Text>
            </Press>
          </KeyboardAwareScrollView>
          <View style={{ padding: 16 }}>
            <Button title={editId ? 'Сохранить' : 'Отправить в группу'} onPress={save} loading={busy} disabled={!filled.length} />
          </View>
        </>
      )}
      <Sheet visible={picking !== null} onClose={() => setPicking(null)} title="Ответственный" actions={[]}>
        <Animated.ScrollView style={{ maxHeight: 380 }}>
          {[null, ...members].map((m) => (
            <RowPress
              key={m?.id ?? 0}
              style={styles.member}
              onPress={() => {
                if (picking) patch(picking, { assignee: m?.id ?? null });
                else setAssignee(m?.id ?? null);
                setPicking(null);
              }}
            >
              {m ? <Avatar size={36} url={m.avatar_url} thumb={m.avatar_thumb_url} letter={m.avatar_letter} seed={m.id} /> : <Avatar size={36} icon="person-remove" />}
              <Text style={{ flex: 1, color: c.text, fontSize: 16 }} numberOfLines={1}>
                {m?.name ?? 'Без ответственного'}
              </Text>
            </RowPress>
          ))}
        </Animated.ScrollView>
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  title: { minHeight: 50, borderRadius: 14, paddingHorizontal: 14, fontSize: 17, fontWeight: '600' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, borderRadius: 14, paddingHorizontal: 14 },
  line: { borderRadius: 16, padding: 12, gap: 8 },
  lineTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: 42, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  pick: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 9 },
});
