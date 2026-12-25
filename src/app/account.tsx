import { useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Row, ScreenHeader, SectionLabel } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { getServer } from '@/lib/settings';
import { useColors } from '@/lib/theme';

/** Настройки → Учётная запись: политика и удаление учётной записи (RuStore п. 5.4, политика разд. 17). */
export default function Account() {
  const c = useColors();
  const { user, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const remove = () => {
    setBusy(true);
    api('/api/account/delete/', { json: { password } })
      .then(() => {
        // сервер уже стёр сессию и токены push — здесь только локальный выход
        logout();
        Alert.alert('Учётная запись удалена', 'Личные данные удалены, вход в эту учётную запись больше невозможен.');
      })
      .catch((e) => Alert.alert('Не удалось удалить', e.message))
      .finally(() => setBusy(false));
  };

  const confirm = () => {
    if (!password) return Alert.alert('Введите пароль', 'Пароль подтверждает, что учётную запись удаляете вы.');
    Alert.alert('Удалить учётную запись?', 'Действие нельзя отменить.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: remove },
    ]);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Учётная запись" />
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Card>
          <Row icon="mail-outline" label={user?.email || user?.username || ''} />
          <Row icon="document-text-outline" label="Политика конфиденциальности" onPress={() => Linking.openURL(`${getServer()}/privacy/`).catch(() => {})} />
        </Card>

        <SectionLabel>Удаление учётной записи</SectionLabel>
        <Card>
          <Text style={[styles.text, { color: c.text }]}>После удаления:</Text>
          <Text style={[styles.text, { color: c.textMuted }]}>
            • вход в эту учётную запись станет невозможен — на всех устройствах и на сайте;{'\n'}
            • имя, почта, фото профиля и привязки к Telegram и Bitrix24 будут удалены;{'\n'}
            • уведомления на ваши устройства прекратятся;{'\n'}
            • ваши сообщения в чатах коллег останутся, но будут подписаны «Удалённый пользователь».
          </Text>
          <Text style={[styles.text, { color: c.textMuted }]}>Действие нельзя отменить. Простое удаление приложения с телефона учётную запись не удаляет.</Text>
          <TextInput
            style={[styles.input, { backgroundColor: c.surface2, borderColor: c.border, color: c.text }]}
            value={password}
            onChangeText={setPassword}
            placeholder="Пароль для подтверждения"
            placeholderTextColor={c.textMuted}
            secureTextEntry
            autoComplete="password"
            onSubmitEditing={confirm}
          />
          <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
            <Button title="Удалить учётную запись" kind="danger" onPress={confirm} loading={busy} />
          </View>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 15, lineHeight: 21, paddingHorizontal: 16, paddingTop: 12 },
  input: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 16, margin: 16, marginBottom: 12 },
});
