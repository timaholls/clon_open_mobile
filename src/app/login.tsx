import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { LoginError, fetchCaptcha, useAuth, type CaptchaChallenge } from '@/lib/auth';
import { SERVERS, useSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';

export default function Login() {
  const c = useColors();
  const { login } = useAuth();
  const { server, update } = useSettings();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [answer, setAnswer] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPass, setShowPass] = useState(false);
  // Отступ под клавиатуру — покадрово, как в чате: KeyboardAvoidingView на Android прыгает без анимации.
  // Низ экрана SafeAreaView уже отступил на insets.bottom, его из высоты клавиатуры вычитаем.
  const insets = useSafeAreaInsets();
  // keyboard-controller: height — отрицательный сдвиг вверх на высоту клавиатуры
  const { height: kbHeight } = useReanimatedKeyboardAnimation();
  const kbPad = useAnimatedStyle(() => ({ paddingBottom: Math.max(-kbHeight.get() - insets.bottom, 0) }));

  // Капча на сервере включена всегда (CAPTCHA_ENABLED), одноразовая, живёт 10 минут.
  const reloadCaptcha = () => {
    setAnswer('');
    fetchCaptcha()
      .then(setCaptcha)
      .catch(() => setError('Сервер недоступен. Попробуйте другой сервер ниже.'));
  };
  useEffect(reloadCaptcha, [server]);

  const submit = async () => {
    if (busy) return; // «Войти» на клавиатуре обходит кнопку, которая уже заблокирована
    if (!email.trim() || !password || !answer.trim() || !captcha) {
      setError('Заполните почту, пароль и код с картинки');
      return;
    }
    setBusy(true);
    setError('');
    // без try…finally: React Compiler такой try пока не компилирует
    await (async () => {
      await login({ email: email.trim(), password, captcha: answer.trim(), captcha_id: captcha.captcha_id });
    })().catch((e: any) => {
      setError(e.message || 'Не удалось войти');
      if (e instanceof LoginError && e.captcha) {
        setCaptcha(e.captcha);
        setAnswer('');
      } else reloadCaptcha();
    }).finally(() => {
      setBusy(false);
    });
  };

  const input = [styles.input, { backgroundColor: c.surface, borderColor: c.border, color: c.text }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.View style={[{ flex: 1 }, kbPad]}>
        <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
          <View style={[styles.logo, { backgroundColor: c.accentFill }]}>
            <Ionicons name="chatbubbles" size={34} color="#fff" />
          </View>
          <Text style={[styles.title, { color: c.text }]}>ChatCom</Text>
          <Text style={{ color: c.textMuted, textAlign: 'center', marginBottom: 28 }}>Войдите рабочей почтой</Text>

          <TextInput
            style={input}
            placeholder="Почта"
            placeholderTextColor={c.textMuted}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
          />
          <View>
            <TextInput
              style={[input, { paddingRight: 48 }]}
              placeholder="Пароль"
              placeholderTextColor={c.textMuted}
              secureTextEntry={!showPass}
              autoComplete="password"
              value={password}
              onChangeText={setPassword}
            />
            <Pressable
              onPress={() => setShowPass((v) => !v)}
              style={styles.eye}
              accessibilityLabel={showPass ? 'Скрыть пароль' : 'Показать пароль'}
            >
              <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color={c.textMuted} />
            </Pressable>
          </View>

          <Text style={[styles.label, { color: c.textMuted }]}>Введите код с картинки</Text>
          <Pressable onPress={reloadCaptcha} style={[styles.captchaBox, { borderColor: c.border }]} accessibilityLabel="Обновить картинку">
            {captcha ? (
              <Image source={{ uri: `data:image/png;base64,${captcha.captcha_image}` }} style={{ flex: 1 }} contentFit="contain" />
            ) : null}
          </Pressable>
          <Pressable onPress={reloadCaptcha} style={styles.refresh} hitSlop={8}>
            <Ionicons name="refresh" size={14} color={c.accent} />
            <Text style={{ color: c.accent, fontSize: 13 }}>Другая картинка</Text>
          </Pressable>
          <TextInput
            style={input}
            placeholder="Код"
            placeholderTextColor={c.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            value={answer}
            onChangeText={setAnswer}
            onSubmitEditing={submit}
            returnKeyType="go"
          />

          {error ? <Text style={[styles.error, { color: c.danger }]}>{error}</Text> : null}
          <Button title="Войти" onPress={submit} loading={busy} />

          <Text style={[styles.serverLabel, { color: c.textMuted }]}>Сервер</Text>
          <View style={[styles.segment, { backgroundColor: c.surface, borderColor: c.border }]}>
            {SERVERS.map((s) => {
              const active = s.url === server;
              return (
                <Pressable
                  key={s.url}
                  onPress={() => update({ server: s.url })}
                  style={[styles.segItem, active && { backgroundColor: c.accentFill }]}
                >
                  <Text style={{ color: active ? c.onAccent : c.text, fontWeight: '600' }}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ color: c.textMuted, fontSize: 12, textAlign: 'center', marginTop: 6 }}>{server.replace('https://', '')}</Text>
        </ScrollView>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 24, paddingTop: 48, flexGrow: 1, justifyContent: 'center' },
  logo: { width: 72, height: 72, borderRadius: 22, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 30, fontWeight: '800', textAlign: 'center', marginTop: 16 },
  input: { height: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, fontSize: 16, marginBottom: 12 },
  eye: { position: 'absolute', right: 14, top: 16 },
  label: { fontSize: 13, marginBottom: 8, marginTop: 4 },
  captchaBox: { height: 90, borderRadius: 14, borderWidth: 1, backgroundColor: '#fff', overflow: 'hidden' },
  refresh: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'center', marginVertical: 10 },
  error: { marginBottom: 12, textAlign: 'center' },
  serverLabel: { textAlign: 'center', marginTop: 32, marginBottom: 8, fontSize: 13 },
  segment: { flexDirection: 'row', borderRadius: 14, borderWidth: 1, padding: 4 },
  segItem: { flex: 1, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
