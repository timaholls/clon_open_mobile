# ChatCom — мобильный мессенджер

Клиент корпоративного мессенджера ChatCom для Android и iOS (Expo SDK 57, React Native, TypeScript,
Expo Router). Бэкенд — Django-проект `clon_openAI`, тот же, что у веб-мессенджера; серверная часть
не менялась. Контракт API — [docs/API.md](docs/API.md).

Дизайн — по прототипу «Pulse», но в зелёной гамме сайта и под названием ChatCom.

## Запуск

```bash
npm install
cp .env.example .env.local   # вписать EXPO_PUBLIC_MOBILE_API_SECRET
npx expo start               # QR-код → приложение Expo Go на телефоне
```

**Android-эмулятор и `adb` на рабочей машине не использовать** (падает ядро) — только телефон через
Expo Go или собранный APK. Скрипты `android`/`ios` из шаблона удалены специально.

Проверки: `npm run typecheck`, `npm run lint`.

## Сборка (EAS, в облаке — Mac не нужен)

```bash
npm install -g eas-cli
eas login
eas init                                  # привязать проект к аккаунту expo.dev
eas env:create --name EXPO_PUBLIC_MOBILE_API_SECRET --value <секрет> --environment preview --environment production --visibility sensitive
eas build -p android --profile preview    # APK для внутренней установки
eas build -p ios --profile production     # нужен Apple Developer аккаунт
```

`.env.local` в облачную сборку не попадает (он в `.gitignore`) — поэтому секрет заводится через
`eas env:create`.

## Что сделано

Вход (почта + пароль + капча, переключение сервера: резервный по умолчанию / основной), список
чатов (закреплённые, фильтры «Все/Личные/Группы», папки вкладками, поиск людей и чатов, закрепить,
без звука, прочитать, скрыть), переписка (реалтайм по WebSocket, догрузка истории, ответ, правка,
удаление у себя/у всех, реакции, пересылка, копирование, поиск по диалогу с переходом, «печатает…»,
галочки прочтения), вложения (фото/видео из галереи и камеры, файлы, голосовые, просмотр, сохранение
под исходным именем), контакты, профиль пользователя и группы с вложениями «Медиа/Файлы/Ссылки»,
создание группы, участники и роли, свой профиль с аватаром, каналы уведомлений, папки, тёмная/светлая
тема, пуши (Android).

**Звонки** — кнопка во вкладках есть, раздел — заглушка «скоро». **Не переносились** (как и решено
для мобильного клиента): чек-листы, авто-удаление, истории, инвайт-ссылки.

## Важные решения

- **Авторизация** — сессионная кука Django; HMAC-подпись каждого запроса заменяет CSRF
  (`src/lib/api.ts`). Сессия у каждого домена своя: при смене сервера, возможно, придётся войти снова.
- **Отправка — по HTTP** (`/messenger/api/send-message/`), сокет — только для получения событий.
  Сервер рассылает то же событие; дубли отсекаются по `id`.
- **Живучесть сокета** (`src/lib/ws.ts`) — правила веб-клиента: реконнект без лимита, живость по
  pong, после обрыва или возврата из фона — `resync` (добор сообщений по HTTP).
- **Пуши только на Android.** Сервер шлёт через FCM; на iOS нужен FCM-токен
  (`@react-native-firebase/messaging`) и APNs-ключ в Firebase — не сделано. В Expo Go на Android
  пуши не работают, только в сборке EAS; для неё нужен `google-services.json` из того же
  Firebase-проекта, что у сервера (`"android": { "googleServicesFile": "./google-services.json" }`
  в `app.json`).
- `fcm/register` на сервере удаляет остальные токены пользователя — пуши приходят на одно,
  последнее зарегистрированное устройство.

## Структура

```
src/app/            экраны (Expo Router): login, (tabs)/{index,calls,contacts,settings},
                    chat/[id], user/[id], group/[id], new-group, folders, profile, notifications
src/components/     ChatRow, MessageBubble, Composer, media, AttachmentsTabs, UserPicker, ChatPicker, ui
src/lib/            api (подпись, fetch), auth, settings (сервер/тема), ws (сокет), chats (стор списка),
                    messages (отправка/пересылка), push, format, theme, types, nav
```
