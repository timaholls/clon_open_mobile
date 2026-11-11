import { router, useNavigation } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ScreenHeader } from '@/components/ui';
import { UserList } from '@/components/UserPicker';
import { api } from '@/lib/api';
import { callsAvailable, joinCall } from '@/lib/calls';
import { dayTime, parseWhen } from '@/lib/format';
import { lkUnavailable } from '@/lib/lk';
import { useColors } from '@/lib/theme';
import type { Call, UserShort } from '@/lib/types';

type When = 'now' | '30m' | '1h' | 'tomorrow' | 'custom';
const PRESETS: { key: When; label: string }[] = [
  { key: 'now', label: 'Сейчас' },
  { key: '30m', label: 'Через 30 мин' },
  { key: '1h', label: 'Через час' },
  { key: 'tomorrow', label: 'Завтра в 10:00' },
  { key: 'custom', label: 'Своё время' },
];

function whenDate(w: When, custom: string): Date | null {
  const now = new Date();
  if (w === '30m') return new Date(now.getTime() + 30 * 60_000);
  if (w === '1h') return new Date(now.getTime() + 60 * 60_000);
  if (w === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0);
  if (w === 'custom') return parseWhen(custom, now);
  return null;
}

/** Новая конференция: название, участники, сейчас или к назначенному времени. */
export default function NewConference() {
  const c = useColors();
  const navigation = useNavigation();
  const [title, setTitle] = useState('');
  const [video, setVideo] = useState(true);
  const [when, setWhen] = useState<When>('now');
  const [custom, setCustom] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  // постоянная ссылка: ввод названия не перерисовывает список сотрудников (UserList — memo)
  const toggle = useCallback(
    (u: UserShort) =>
      setSelected((s) => {
        const n = new Set(s);
        if (!n.delete(u.id)) n.add(u.id);
        return n;
      }),
    [],
  );

  const at = whenDate(when, custom);
  const create = async () => {
    if (when === 'custom' && !at) return Alert.alert('Время', 'Введите дату и время в виде 24.10 14:30.');
    if (when === 'now' && !callsAvailable()) return Alert.alert('Звонки недоступны', lkUnavailable);
    setBusy(true);
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      const r = await api<{ call: Call }>('/messenger/api/calls/conferences/', {
        json: { title: title.trim() || 'Конференция', user_ids: [...selected], scheduled_at: at ? at.toISOString() : null, video },
      });
      // пока ждали ответа, экран могли закрыть — тогда replace заменил бы сами вкладки
      if (!navigation.isFocused()) return;
      if (r.call.status === 'scheduled') {
        router.back();
        Alert.alert('Конференция запланирована', `Начало ${dayTime(r.call.scheduled_at)}. Участникам отправлены приглашения.`);
      } else if (joinCall(r.call.id, { name: r.call.title })) router.replace('/call');
    })().catch((e: any) => {
      Alert.alert('Конференция не создана', e.message);
    }).finally(() => {
      setBusy(false);
    });
  };

  const input = [styles.input, { backgroundColor: c.surface, borderColor: c.border, color: c.text }];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Новая конференция" />
      <View style={{ paddingHorizontal: 16 }}>
        <TextInput style={input} value={title} onChangeText={setTitle} placeholder="Название, например «Планёрка»" placeholderTextColor={c.textMuted} maxLength={200} />
        <View style={[styles.switchRow, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={{ flex: 1, color: c.text, fontSize: 16 }}>С видео</Text>
          <Switch value={video} onValueChange={setVideo} trackColor={{ true: c.accentFill }} />
        </View>
        <Text style={[styles.label, { color: c.textMuted }]}>Когда</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={{ flexGrow: 0 }}>
        {PRESETS.map((p) => {
          const on = p.key === when;
          return (
            <Pressable
              key={p.key}
              onPress={() => setWhen(p.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.chip, { backgroundColor: on ? c.accentFill : c.surface2, opacity: pressed ? 0.75 : 1 }]}
            >
              <Text style={{ color: on ? c.onAccent : c.text, fontWeight: '600' }}>{p.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ paddingHorizontal: 16 }}>
        {when === 'custom' ? (
          <TextInput style={input} value={custom} onChangeText={setCustom} placeholder="ДД.ММ ЧЧ:ММ, например 24.10 14:30" placeholderTextColor={c.textMuted} keyboardType="numbers-and-punctuation" />
        ) : null}
        <Text style={[styles.label, { color: c.textMuted }]}>
          {at ? `Начало ${dayTime(at.toISOString())}` : when === 'now' ? 'Начнётся сразу, участникам придёт приглашение' : ''}
          {selected.size ? ` · участников: ${selected.size}` : ' · участники — по желанию, можно поделиться ссылкой'}
        </Text>
      </View>
      <UserList selected={selected} onToggle={toggle} />
      <View style={{ padding: 16 }}>
        <Button title={when === 'now' ? 'Начать конференцию' : 'Запланировать'} onPress={create} loading={busy} disabled={when === 'custom' && !at} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  input: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 16, marginBottom: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, marginBottom: 10 },
  label: { fontSize: 13, marginBottom: 8 },
  chips: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
