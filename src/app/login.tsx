import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, FadeInDown, interpolateColor, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ScalePress, Segmented, type IconName } from '@/components/ui';
import { LoginError, fetchCaptcha, useAuth, type CaptchaChallenge } from '@/lib/auth';
import { SERVERS, useSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';

export default function Login() {
  const c = useColors();
  const { login } = useAuth();
  const { server, update } = useSettings();
  const demo = SERVERS.find((s) => s.url === server)?.demo;
  const [email, setEmail] = useState(demo?.email ?? '');
  const [password, setPassword] = useState(demo?.password ?? '');
  // выбрали «Демо» — подставляем его учётку, остаётся ввести код с картинки
  const pickServer = (url: string) => {
    update({ server: url });
    const d = SERVERS.find((s) => s.url === url)?.demo;
    if (d) {
      setEmail(d.email);
      setPassword(d.password);
    }
  };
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

  // ошибка — форма коротко «качает головой», как экран пароля iOS
  const shake = useSharedValue(0);
  useEffect(() => {
    if (error) shake.set(withSequence(withTiming(-10, { duration: 50 }), withRepeat(withTiming(10, { duration: 70 }), 3, true), withTiming(0, { duration: 50 })));
  }, [error, shake]);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));
  // «другая картинка» — значок делает оборот
  const spin = useSharedValue(0);
  const spinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.get()}deg` }] }));
  const newCaptcha = () => {
    spin.set(withTiming(spin.get() + 360, { duration: 500 }));
    reloadCaptcha();
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.View style={[{ flex: 1 }, kbPad]}>
        <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
          {/* логотип — градиентная плитка с мягким свечением, выплывает при открытии */}
          <Animated.View entering={FadeInDown.springify().damping(18)} style={[styles.logoShell, { boxShadow: '0 12px 32px rgba(21, 128, 61, 0.45)' }]}>
            <LinearGradient colors={['#22c55e', '#15803d']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.logo}>
              <Ionicons name="chatbubbles" size={38} color="#fff" />
            </LinearGradient>
          </Animated.View>
          <Animated.View entering={FadeInDown.delay(80).springify().damping(18)}>
            <Text style={[styles.title, { color: c.text }]}>ChatCom</Text>
            <Text style={{ color: c.textMuted, textAlign: 'center', marginBottom: 32, fontSize: 16 }}>Войдите рабочей почтой</Text>
          </Animated.View>

          <Animated.View style={shakeStyle}>
            <Field
              delay={160}
              icon="mail-outline"
              placeholder="Почта"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <Field
              delay={220}
              icon="lock-closed-outline"
              placeholder="Пароль"
              secureTextEntry={!showPass}
              autoComplete="password"
              value={password}
              onChangeText={setPassword}
              right={
                <Pressable onPress={() => setShowPass((v) => !v)} hitSlop={10} accessibilityLabel={showPass ? 'Скрыть пароль' : 'Показать пароль'}>
                  <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color={c.textMuted} />
                </Pressable>
              }
            />

            {/* капча — карточкой: заголовок, картинка на белом, поле кода внутри */}
            <Animated.View entering={FadeInDown.delay(280).springify().damping(18)} style={[styles.captchaCard, { backgroundColor: c.surface }]}>
              <View style={styles.captchaHead}>
                <Ionicons name="shield-checkmark" size={18} color={c.accent} />
                <Text style={{ flex: 1, color: c.text, fontSize: 15, fontWeight: '600' }}>Код с картинки</Text>
                <ScalePress onPress={newCaptcha} scaleTo={0.88} style={[styles.refreshBtn, { backgroundColor: c.surface2 }]} accessibilityRole="button" accessibilityLabel="Другая картинка">
                  <Animated.View style={spinStyle}>
                    <Ionicons name="refresh" size={18} color={c.accent} />
                  </Animated.View>
                </ScalePress>
              </View>
              <Pressable onPress={newCaptcha} style={styles.captchaBox} accessibilityLabel="Картинка с кодом, нажмите — другая">
                {captcha ? (
                  <Image source={{ uri: `data:image/png;base64,${captcha.captcha_image}` }} style={{ flex: 1 }} contentFit="contain" transition={200} />
                ) : (
                  <ActivityIndicator color={c.accent} style={{ flex: 1 }} />
                )}
              </Pressable>
              <Field
                inCard
                icon="keypad-outline"
                placeholder="Введите код"
                autoCapitalize="characters"
                autoCorrect={false}
                autoComplete="off"
                value={answer}
                onChangeText={setAnswer}
                onSubmitEditing={submit}
                returnKeyType="go"
              />
            </Animated.View>
          </Animated.View>

          {error ? (
            <Animated.Text entering={FadeIn.duration(200)} style={[styles.error, { color: c.danger }]} selectable>
              {error}
            </Animated.Text>
          ) : null}
          <Animated.View entering={FadeInDown.delay(340).springify().damping(18)}>
            <Button title="Войти" onPress={submit} loading={busy} />
          </Animated.View>

          <Animated.View entering={FadeIn.delay(450).duration(300)}>
            <Text style={[styles.serverLabel, { color: c.textMuted }]}>Сервер</Text>
            <Segmented items={SERVERS.map((s) => [s.url, s.label] as const)} value={server} onChange={pickServer} />
            <Text style={{ color: c.textMuted, fontSize: 12, textAlign: 'center', marginTop: 6 }}>{server.replace('https://', '')}</Text>
          </Animated.View>
        </ScrollView>
      </Animated.View>
    </SafeAreaView>
  );
}

/** Поле ввода: значок слева, при фокусе мягко загорается зелёная рамка; delay — каскад появления. */
function Field({ icon, right, delay, inCard, onFocus, onBlur, ...props }: TextInputProps & { icon: IconName; right?: ReactNode; delay?: number; inCard?: boolean }) {
  const c = useColors();
  const f = useSharedValue(0);
  const idle = inCard ? c.surface2 : c.surface;
  const ring = useAnimatedStyle(() => ({ borderColor: interpolateColor(f.get(), [0, 1], [idle, c.accent]) }));
  return (
    <Animated.View
      entering={delay !== undefined ? FadeInDown.delay(delay).springify().damping(18) : undefined}
      style={[styles.field, { backgroundColor: idle }, inCard && { marginBottom: 0 }, ring]}
    >
      <Ionicons name={icon} size={20} color={c.textMuted} />
      <TextInput
        {...props}
        placeholderTextColor={c.textMuted}
        style={{ flex: 1, height: '100%', color: c.text, fontSize: 16.5 }}
        onFocus={(e) => {
          f.set(withTiming(1, { duration: 180 }));
          onFocus?.(e);
        }}
        onBlur={(e) => {
          f.set(withTiming(0, { duration: 180 }));
          onBlur?.(e);
        }}
      />
      {right}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 24, paddingTop: 48, flexGrow: 1, justifyContent: 'center' },
  logoShell: { width: 84, height: 84, borderRadius: 26, alignSelf: 'center' },
  logo: { flex: 1, borderRadius: 26, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 34, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center', marginTop: 20 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 56,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    marginBottom: 12,
  },
  captchaCard: { borderRadius: 20, borderCurve: 'continuous', padding: 12, gap: 10, marginBottom: 16 },
  captchaHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 },
  refreshBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  captchaBox: { height: 84, borderRadius: 14, borderCurve: 'continuous', backgroundColor: '#fff', overflow: 'hidden' },
  error: { marginBottom: 12, textAlign: 'center', fontSize: 14.5 },
  serverLabel: { textAlign: 'center', marginTop: 32, marginBottom: 8, fontSize: 13 },
});
