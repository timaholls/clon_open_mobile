import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { Press } from '@/components/Press';
import { deleteChecklist, dueLabel, isLate, toggleItem, type Checklist, type ChecklistItem } from '@/lib/checklists';
import { success, tick } from '@/lib/haptics';

type Props = {
  cl: Checklist;
  fg: string;
  muted: string;
  accent: string;
  /** карточка после действия; нет — только просмотр (копия в меню, предпросмотр чата) */
  onChange?: (cl: Checklist) => void;
  onLongPress?: () => void;
};

const without = (f: Record<number, boolean>, id: number) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== id)) as Record<number, boolean>;

/** Чек-лист в сообщении: полоса готовности и пункты с отметками. */
export function ChecklistCard({ cl, fg, muted, accent, onChange, onLongPress }: Props) {
  // отметка видна сразу, сервер догоняет; отказал — возвращается
  const [flip, setFlip] = useState<Record<number, boolean>>({});
  const isDone = (it: ChecklistItem) => flip[it.id] ?? it.is_done;
  const done = cl.items.filter(isDone).length;
  const total = cl.items.length;

  const toggle = (it: ChecklistItem) => {
    const next = !isDone(it);
    if (next && done + 1 === total) success();
    else tick();
    setFlip((f) => ({ ...f, [it.id]: next }));
    toggleItem(cl.id, it.id, next)
      .then((card) => onChange?.(card))
      .catch((e: any) => Alert.alert('Не отмечено', e.message))
      .finally(() => setFlip((f) => without(f, it.id)));
  };
  const remove = () =>
    Alert.alert('Удалить чек-лист?', `«${cl.title}» пропадёт у всех участников.`, [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: () => void deleteChecklist(cl.id).catch((e: any) => Alert.alert('Не удалено', e.message)) },
    ]);

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="checkbox" size={20} color={accent} />
        <Text style={[styles.title, { color: fg }]}>{cl.title}</Text>
        <Text style={[styles.count, { color: muted }]}>
          {done}/{total}
        </Text>
      </View>
      {cl.assignee_name ? <Text style={{ color: muted, fontSize: 12.5 }}>Ответственный: {cl.assignee_name}</Text> : null}
      <View style={[styles.track, { backgroundColor: `${accent}33` }]}>
        <Animated.View style={[styles.bar, { backgroundColor: accent, width: `${total ? Math.round((100 * done) / total) : 0}%`, transitionProperty: 'width', transitionDuration: 260 }]} />
      </View>
      {cl.items.map((it) => {
        const on = isDone(it);
        return (
          <Press
            key={it.id}
            haptic="none"
            scaleTo={0.98}
            disabled={!it.can_toggle || !onChange || it.id in flip}
            onPress={() => toggle(it)}
            onLongPress={onLongPress}
            delayLongPress={250}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on, disabled: !it.can_toggle }}
            style={styles.item}
          >
            <View style={[styles.box, { borderColor: on ? accent : muted, backgroundColor: on ? accent : 'transparent', opacity: it.can_toggle ? 1 : 0.55 }]}>
              {on ? (
                <Animated.View entering={ZoomIn.springify().damping(12).stiffness(320)}>
                  <Ionicons name="checkmark" size={14} color="#fff" />
                </Animated.View>
              ) : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: on ? muted : fg, fontSize: 15, lineHeight: 20, textDecorationLine: on ? 'line-through' : 'none' }}>{it.task}</Text>
              {it.description ? <Text style={{ color: muted, fontSize: 13, lineHeight: 17 }}>{it.description}</Text> : null}
              {it.assignee_name || it.due_date ? (
                <Text style={{ color: muted, fontSize: 12.5, marginTop: 1 }}>
                  {it.assignee_name}
                  {it.assignee_name && it.due_date ? ' · ' : ''}
                  {it.due_date ? <Text style={!on && isLate(it.due_date) ? styles.late : null}>до {dueLabel(it.due_date)}</Text> : null}
                </Text>
              ) : null}
            </View>
          </Press>
        );
      })}
      {cl.can_manage && onChange ? (
        <View style={styles.manage}>
          <Press onPress={() => router.navigate({ pathname: '/checklist', params: { chat: String(cl.chat_id), id: String(cl.id) } })} hitSlop={6} accessibilityRole="button">
            <Text style={{ color: accent, fontWeight: '600', fontSize: 14 }}>Изменить</Text>
          </Press>
          <Press onPress={remove} hitSlop={6} accessibilityRole="button">
            <Text style={{ color: muted, fontWeight: '600', fontSize: 14 }}>Удалить</Text>
          </Press>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: 262, gap: 6, paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 16, fontWeight: '700' },
  count: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginVertical: 2 },
  bar: { height: 5, borderRadius: 3 },
  item: { flexDirection: 'row', gap: 10, paddingVertical: 5 },
  box: { width: 21, height: 21, borderRadius: 7, borderWidth: 1.6, alignItems: 'center', justifyContent: 'center' },
  late: { color: '#ef4444', fontWeight: '600' },
  manage: { flexDirection: 'row', gap: 20, paddingTop: 4 },
});
