import * as Sentry from '@sentry/react-native';
import { useNavigationContainerRef } from 'expo-router';
import { useEffect } from 'react';
import { setOnApiError } from './api';

// Сбор падений и замеры скорости. DSN — из EXPO_PUBLIC_SENTRY_DSN (проект на sentry.io или свой
// Sentry/GlitchTip); без него ничего не отправляется и приложение работает как раньше.
const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN || '';

// время открытия экранов (переход → первый кадр) — по навигации Expo Router
// useDispatchedActionData: фоновая предзагрузка вкладок (PRELOAD, lib/prefetch) и смена параметров —
// не переходы; без неё каждая давала «Route Change» на 15 с, которых человек не ждал.
// ...ForPreloadedRoutes: открытие заранее подготовленной вкладки тоже замеряем.
const navigation = DSN
  ? Sentry.reactNavigationIntegration({
      enableTimeToInitialDisplay: true,
      useDispatchedActionData: true,
      enableTimeToInitialDisplayForPreloadedRoutes: true,
    })
  : null;

/** Адрес без ?query: в нём бывает текст поиска (search-users?q=…), в отчёт он не должен попасть. */
const noQuery = (s?: string) => s?.replace(/\?.*$/, '');

if (DSN) {
  Sentry.init({
    dsn: DSN,
    // тексты сообщений и ответы API в отчёт не кладём — только стек, устройство и тайминги
    sendDefaultPii: false,
    // замеры скорости: каждый 3-й сеанс — старт приложения, открытие экранов, запросы, медленные кадры
    tracesSampleRate: 0.3,
    // профиль (стек вызовов) — к каждому десятому из них, то есть у 3 %: видно, какая функция держала
    // JS во время подвисаний (stall), но сама запись профиля тоже тормозит. Ищем причину — временно 1.0
    profilesSampleRate: 0.1,
    enableAppStartTracking: true,
    enableNativeFramesTracking: true,
    enableStallTracking: true,
    integrations: navigation ? [navigation] : [],
    beforeSendTransaction(event) {
      event.spans?.forEach((s) => {
        s.description = noQuery(s.description);
        if (s.data && typeof s.data.url === 'string') s.data.url = noQuery(s.data.url);
        if (s.data) delete s.data['http.query'];
      });
      return event;
    },
    enabled: !__DEV__,
  });
}

// Ошибки запросов, которые человек видит («Не отправлено», «Ошибка сервера»), — в Sentry с причиной:
// метод, адрес без query, код, ответ сервера, тип и размер файла. Одна группа на адрес + код.
if (DSN)
  setOnApiError((e, f) => {
    Sentry.captureException(e, {
      level: f.status === 0 ? 'warning' : 'error',
      fingerprint: ['api', f.method, f.path, String(f.status)],
      tags: { 'api.path': f.path, 'api.status': String(f.status), ...(f.file ? { 'file.type': f.file.type } : {}) },
      extra: { message: f.message, detail: f.detail, fileBytes: f.file?.size, sentBytes: f.file?.sent },
    });
  });

export const withMonitoring = (C: React.ComponentType<Record<string, unknown>>) => (DSN ? Sentry.wrap(C) : C);

/** Подключить замеры экранов к навигации — один раз в корне приложения. */
export function useMonitorNavigation() {
  const ref = useNavigationContainerRef();
  useEffect(() => {
    if (ref && navigation) navigation.registerNavigationContainer(ref);
  }, [ref]);
}

/** Ошибка, пойманная экраном (ScreenError), — в Sentry: падения приложения она уже не вызывает. */
export function reportError(e: unknown) {
  if (DSN) Sentry.captureException(e);
  else if (__DEV__) console.warn('[screen error]', e);
}

/** Привязать отчёты к сотруднику (только id) — чтобы понимать, у кого падает. */
export function setMonitoringUser(id: number | null) {
  if (DSN) Sentry.setUser(id ? { id: String(id) } : null);
}
