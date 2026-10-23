import * as Sentry from '@sentry/react-native';

// Сбор падений. DSN — из EXPO_PUBLIC_SENTRY_DSN (проект на sentry.io или свой Sentry/GlitchTip);
// без него ничего не отправляется и приложение работает как раньше.
const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN || '';

if (DSN) {
  Sentry.init({
    dsn: DSN,
    // тексты сообщений и ответы API в отчёт не кладём — только стек и устройство
    sendDefaultPii: false,
    tracesSampleRate: 0,
    enabled: !__DEV__,
  });
}

export const withMonitoring = (C: React.ComponentType<Record<string, unknown>>) => (DSN ? Sentry.wrap(C) : C);

/** Привязать отчёты к сотруднику (только id) — чтобы понимать, у кого падает. */
export function setMonitoringUser(id: number | null) {
  if (DSN) Sentry.setUser(id ? { id: String(id) } : null);
}
