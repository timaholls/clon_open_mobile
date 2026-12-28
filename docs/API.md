# Контракт API бэкенда (clon_openAI) для мобильного клиента

Снято с кода сервера 2026-10-08. Ссылки на файлы — в репозитории `clon_openAI`.

## Подводные камни

1. **Авторизация только сессионной кукой** `sessionid`. `token` из ответа логина нигде не проверяется.
2. **Нет сессии → 302 на `/login/`**, а не 401 (`@login_required`). fetch молча идёт за редиректом
   и получает HTML: признак протухшей сессии — `/login/` в `res.url` или не-JSON `content-type`.
3. **Каждый запрос подписывается HMAC**, иначе POST упадёт на CSRF.
4. **`send-message` с `chat_id` — только для групп.** Личный чат: `receiver_id` собеседника
   (для «Избранного» — свой id).
5. **`user-chats` кэшируется на 10 с** и не сбрасывается на «прочитано» — для свежих счётчиков `nocache=1`.
6. **Даты** — UTC `"2026-10-08T12:34:56.123456Z"`, пустая строка = нет. Исключения: списки вложений
   (`"dd.mm.YYYY"`), `last_seen` (человекочитаемая строка).
7. `group_member_added/removed`, `group_info_updated` — у консьюмера есть обработчики (с 2026-10-08;
   раньше сокет на них закрывался), клиент обновляет экран группы и список.

## Подпись (chatgpt_app/mobile_client_auth.py)

```
X-ChatCom-Client:    chatcom-android            (MOBILE_APP_CLIENT_ID)
X-ChatCom-Timestamp: unix-секунды, допуск ±300 с
X-ChatCom-Signature: hex(HMAC_SHA256(MOBILE_APP_API_SECRET, "{client}:{ts}:{METHOD}:{path}"))
```
`path` — без query-строки, со слешем на конце. Работает для `/api/login/`, `/api/captcha/`,
`/api/profile/`, `/api/account/delete/`, `/logout/`, `/messenger/api/*`. Подпись — не аутентификация.

## Вход

- `GET /api/captcha/` → `{captcha_id, captcha_image (base64 PNG без data:), require_captcha}`.
  Капча включена всегда, одноразовая, 10 минут, 5 символов без учёта регистра.
- `POST /api/login/` (JSON) `{email, password, captcha, captcha_id}` →
  `{user:{id,username,email}, token, expires_at, session_key}` + кука `sessionid` (30 дней).
  `session_key` (= значение куки `sessionid`) отдаётся только подписанному клиенту — его
  шлём заголовком `X-ChatCom-Session` в рукопожатии WebSocket (в Expo Go сокет не берёт куки из хранилища fetch)
  и в загрузке файлов через XHR (нативный стек подменяет выставленный `Cookie`); в HTTP сервер берёт его только у подписанных запросов.
  Ошибки 400/401/403 `{error, require_captcha?, captcha_id?, captcha_image?}` — новую капчу показать.
- `POST /logout/` → 302 (HTML). Перед ним — `fcm/unregister`.
- `GET|POST /api/profile/` → `{id, username, email, full_name, departments[], avatar_letter, avatar_url}`;
  POST multipart: файл `avatar` (≤5 МБ) или `action=remove_avatar`.
- `POST /api/account/delete/` (JSON) `{password}` → `{ok:true}`; 403 `{error}` — неверный пароль.
  Удаление своей учётки (RuStore п. 5.4): обезличивание — неактивна, без пароля, ФИО → «Удалённый
  пользователь», почта/аватар/Telegram/Bitrix стёрты, токены push и входа удалены, сессия закрыта.
  Сообщения в чатах остаются. Экран — `src/app/account.tsx` (Настройки → Учётная запись).

## Объекты

**Message** (messenger/message_format.py):
`{id, content, sender_id, sender_name, created_at, edited_at|null, is_own, is_read, has_attachment,
attachment:{url,name,type,thumb_url,preview_url,duration,width,height}|null, reply_to:{id,sender_name,content}|null, is_revoked,
reactions:[{emoji,count,includes_me}], read_by_users?, album_id:string|null, is_sticker:bool}`.
`album_id` — общий id фото/видео одной пачки (см. «Альбомы» ниже); `is_sticker: true` — вложение-стикер
(`type: image`, `content: ''`, `preview_url: null` — показывать `url`, у PNG/WebP прозрачность). У отозванных
`album_id: null, is_sticker: false`.
`checklist` — карточка чек-листа (у `attachment.type = checklist`): `{id,title,chat_id,assignee_*,progress_percent,done_count,total_count,items:[{id,task,description,due_date,is_done,done_by_name,assignee_*,can_toggle}],can_manage}`; `is_notice: true` — от служебного отправителя; `line_client_id` — обращение в подразделение.
`service: object|null` — служебное сообщение (сервер, `messenger/service_messages.py`); `content` уже
содержит тот же смысл текстом, так что без поддержки оно выглядит обычным сообщением.
- `{type: "call", call_id, kind: "direct"|"group", video, status: "ended"|"missed"|"declined"|"cancelled",
  duration}` — история звонка, `sender` = звонивший, `duration` (с) > 0 — поговорили. Рисовать карточкой:
  своё — «Исходящий», чужое с `duration` — «Входящий», иначе «Пропущенный»/«Отклонённый», кнопка — перезвонить.
- `{type: "group_created"|"member_added"|"member_joined"|"member_removed"|"member_left", actor_id,
  actor_name, user_ids, user_names}` — состав группы: серой плашкой по центру, без пузыря и автора.
`type`: `image|video|audio|document|other|link|checklist`. В событиях сокета добавлены
`chat_id, chat_title, is_group`, а `is_own/is_read/includes_me` посчитаны **для отправителя**.
У ссылки (`type: link`) `url` — первый адрес из текста, файла нет. В ответе `send-message` и в
`new_message` у чистой ссылки (в тексте только URL) `content: ''` — рисовать по `attachment.url`;
в истории у таких сообщений `content` = URL.

**ChatItem** (`user-chats`): `{id, is_group, unread_count, is_pinned, is_muted, is_archived, other_user?,
title?, avatar_letter?, last_message:{content,created_at,is_own,has_attachment,attachment,own_is_read?}|null,
last_activity}`. У групп ещё `avatar_url`, `avatar_thumb_url` (картинка группы; пустые строки —
нет, рисовать `avatar_letter`). Те же два поля у групп в `chat-data-by-id`, `folders/<id>/chats/`,
`folders/<id>/available-chats/`, `search-users` (`chats[]`, где `is_group`), а в `group-members` —
как `chat_avatar_url`, `chat_avatar_thumb_url`. Миниатюра — тот же `avatar-thumb`, адрес меняется
с картинкой.

**OtherUser**: `{id, name, username, department, avatar_letter, avatar_url, is_self, status:"Online"|"Offline", last_seen}`.

У видео там же `duration` — секунды или `null` (у нового видео есть сразу в ответе
`send-message`, у старых появляется после первого запроса миниатюры).
У фото и видео в `attachment` и в списках вложений:

- `thumb_url` — миниатюра 480 px для сетки «Медиа» (`GET /messenger/api/thumb/<подписанный
  токен>/` → 302 на копию в S3, без входа);
- `preview_url` — тот же адрес с `?s=1280`: копия 1280 px по длинной стороне (JPEG) для пузыря
  в ленте. `null` у GIF (кадр без анимации) и у не-медиа — тогда показывать `url`;
- `width`, `height` — размер оригинала в пикселях **как он показывается** (EXIF-поворот фото и
  поворот видео уже учтены), чтобы сразу отвести под вложение место нужной формы. `null` — сервер
  ещё не знает (старые сообщения; появляется после первого запроса миниатюры), тогда форму брать с
  загруженной картинки. У старых фото, чья миниатюра была сделана раньше, это может быть размер
  миниатюры — форма та же. У документов, ссылок и аудио — `null`.

Оригинал `url` — только в полноэкранном просмотре. Адреса постоянные (подпись без метки
времени) — кэшировать по URL можно. У видео миниатюра — кадр (~1 с); если кадр не получился
(нет ffmpeg на сервере, битый файл) — **404**, рисовать заглушку. У фото при сбое — 302 на оригинал.
Событие сокета `new_message` несёт то же полное вложение.

Везде, где есть `avatar_url` (OtherUser, profile, all-users, участники групп, сообщения —
всё, что собирает `user_avatar_fields`), рядом `avatar_thumb_url`: миниатюра 192 px
(`GET /messenger/api/avatar-thumb/<токен>/` → 302 на JPEG в S3, `Cache-Control` 7 дней, без
входа; при сбое — 302 на оригинал). Пустая строка — аватара нет. Адрес меняется вместе с
аватаром, поэтому кэшировать по URL можно бессрочно. В списках брать её, `avatar_url` —
для крупного просмотра.

URL файлов — абсолютные S3 (публичные); без S3 — относительные `/media/...`.

## /messenger/api/

| Метод и путь | Тело / query | Ответ |
|---|---|---|
| GET `user-chats/` | `limit`(40), `offset`, `nocache=1`, `archived=only\|exclude`, `sort=activity\|unread\|name`, `system=exclude` (без служебных чатов и обращений в моё подразделение) | `{chats, total, has_more}`; с `archived=exclude` ещё `archived_count` (чатов в архиве) и `archived_unread` (из них с непрочитанными) |
| POST `chat/<chat_id>/archive/` | `{archived: bool}` (строго bool, иначе 400) | `{success, archived}`; 403 — не участник |
| GET `stickers/` | — | `{packs:[{id,title,stickers:[{id,url,emoji,width,height}]}]}` — только включённые непустые наборы (наполняются в админке) |
| GET `gifs/` | `q` (пусто — популярные), `pos` (= `next` прошлой страницы) | `{enabled, results:[{id, preview_url, width, height}], next:string\|null}`; без ключа Tenor на сервере `{enabled:false, results:[], next:null}` — кнопку GIF прятать. 24 за страницу, кэш 10 мин; сбой Tenor — пустые `results` |
| GET `chat-data/<user_id>/` | `page`, `per_page` | создаёт личный чат при необходимости; `{chat:{id,is_group,other_user,messages[],is_pinned}, pagination:{has_more}}` |
| GET `chat-data-by-id/<chat_id>/` | `page`, `per_page` | то же + у групп `title, members_count, avatar_letter, my_group_role` |
| GET `chat-messages/<chat_id>/` | `per_page` | `{messages (по возрастанию), has_more}` — последние |
| GET `load-older-messages/<chat_id>/` | `before_message_id`, `per_page` | `{messages, has_more}` |
| GET `chat-messages/<chat_id>/search/` | `q` (≥2) | `{messages}` новые первыми, ≤80 |
| GET `search-messages/` | `q` (≥2, иначе пусто), `limit` (30, 1–50), `offset` | поиск по всем своим чатам (кроме скрытых через delete-chat), новые первыми: `{messages:[Message + chat_id, chat_title (группа) \| null, is_group, chat_other_user:{id,name,avatar_url,avatar_thumb_url} \| null], has_more}`. Без удалённых у всех и у себя |
| GET `link-preview/` | `url` | `{url, title, description, image, site_name}` — недостающее пустыми строками. OpenGraph/Twitter/`<title>`; сервер качает ≤512 КБ за 4 с, только http/https, не во внутреннюю сеть; кэш 24 ч (неудача — 1 ч). Ссылка на картинку → `image` = она сама. 400 — пустой `url` |
| POST `send-message/` | JSON `{receiver_id|chat_id, content, reply_to_message_id, forward_from_message_id, client_nonce?, album_id?, sticker_id?, gif_id?}` или multipart с файлом `attachment` (те же поля, кроме `sticker_id`/`gif_id`) | `{success, message}` — тот же Message, что в `new_message` (с `chat_id, chat_title, is_group`). `sticker_id` неизвестен/набор выключен — 400; `gif_id` без ключа Tenor — 400, не скачался — 502 |
| POST `message/<id>/edit/` | `{content}` (свои, без вложения) | `{message}` |
| POST `message/<id>/delete-for-me/` | — | `{success}` |
| POST `message/<id>/delete-for-everyone/` | — (свои, в течение часа) | `{success}` |
| POST `message/<id>/reaction/` | `{emoji}` (то же/пусто — снять) | `{reactions}` |
| GET `message/<id>/download/` | — | файл с исходным именем |
| GET `/messenger/office/<id>/` | подпись как у API, `Accept: text/html` | страница ONLYOFFICE: документ — JSON в `<script id="kf-onlyoffice-config">`, рядом адрес `api.js`. Не Word/Excel/презентация или просмотр не настроен — переадресация на файл |
| POST `mark-messages-read/<chat_id>/` | — | `{marked_count}` |
| GET `group-own-read-state/<chat_id>/` | — | `{statuses:{msg_id:bool}}` |
| POST `chat/<chat_id>/pin/` | — (переключает) | `{is_pinned}` |
| POST `mute-chat/<chat_id>/` | `{mute: bool}` | `{is_muted}` |
| GET `search-users/` | `q` (≥2) | `{users[], chats[], lines:[{subdivision:{id,name}, shared_chat, shared_chat_id, lines:[{department\|null, title, on_shift, mine}]}]}` |
| GET `notices/` | `before_id` | `{items:[{id,chat_id,sender,text,url,file:{name,url}\|null,created_at,is_read}], has_more, unread}`, по 50, новые первыми |
| POST `notices/read/` | `{ids?}` (≤50; без них — последние 50) | `{success, marked, unread}` |
| GET `lines/` | — | «Чаты подразделения»: `{lines:[{key,subdivision,department\|null,title,full_title,waiting,threads:[{chat_id,title,client:{id,name,avatar_*},last:{text,at,by_staff,sender},waiting}]}], waiting}` |
| POST `lines/open/` | `{subdivision_id, department_id\|null, shared?: true}` | `{chat_id\|null, title}`; `null` — чата ещё нет, его создаст `send-message` с `line_subdivision_id`, `line_department_id?`, `line_shared?` вместо адресата |
| POST `group/<chat_id>/checklists/create/` | `{title, assignee_id\|null, items:[{task, description, due_date: ГГГГ-ММ-ДД\|null, assignee_id\|null}]}` (создатель/админ) | `{checklist, group_message_id, dm_message_id}` |
| GET `checklist/<id>/`; POST `checklist/<id>/update/` (то же тело, все поля необязательны; с `items` пункты создаются заново — отметки пропадают, без `items` пункты не трогаются), `checklist/<id>/delete/` | | `{checklist, events}` / `{checklist}` / `{success}` |
| POST `checklist/<id>/item/<item_id>/toggle/` | `{done: bool}` | `{checklist}`; 403 — не ответственный и не админ |
| GET `all-users/` | — | `{users:[{id,full_name,username,department,avatar_letter,avatar_url}]}` |
| GET `user-profile/<user_id>/` | — | `{…, activity_label, dm_chat_id, shared_groups}` |
| POST `create-group/` | `{title, description, participants:[ids]}` | `{chat:{id,…}}` |
| GET `group-members/<chat_id>/` | — | `{members[], current_user_role, chat_title, chat_description}` |
| POST `add-group-member/<id>/`, `remove-group-member/<id>/` | `{user_id}` | `{success}` |
| POST `set-member-role/<id>/` | `{user_id, role: admin|member}` (создатель) | `{role}` |
| POST `leave-group/<id>/`, `destroy-group-for-everyone/<id>/` | — | `{success}` |
| POST `update-group-info/<id>/` | `{title?, description?}` | `{title, description}` |
| POST `group-avatar/<id>/` | multipart: файл `avatar` (jpeg/png/webp/gif, ≤5 МБ) **или** поле `action=remove` (создатель/админ) | `{success, avatar_url, avatar_thumb_url}` (пусто — убрана); 400 — формат/размер, 403 — нет прав. Участникам уходит `group_info_updated` |
| POST `join-group/` | `{token}` — параметр `t` из ссылки-приглашения | `{success, chat_id}`; 400 `{error:"Ссылка недействительна или устарела"}` |
| GET `chat-attachments/<user_id>/`, `group-chat-attachments/<chat_id>/` | `?kind=media\|files\|links&limit=&offset=` (все необязательны) | `{attachments:[{id,url,thumb_url?,preview_url?,duration?,width?,height?,name,type,created_at,sender_name}]}` (без аудио, новые первыми); у группы без `kind` ещё `checklists[]`. `kind`: media = image+video, files = document+other, links = link. С `limit` (1–200, `offset` ≥ 0) — страница + `has_more:bool`, `total:int` (всего такого вида) |
| POST `delete-chat/<id>/` | — | скрыть у себя (вернётся с новым сообщением) |
| POST `delete-chat-history/<id>/` | — | очистить у себя |
| GET `folders/`; POST `folders/create/`, `folders/<id>/update/` `{name}`, `folders/<id>/delete/` | | `{folders}` / `{folder}` |
| GET `folders/<id>/chats/`, `folders/<id>/available-chats/`; POST `folders/<id>/add-chat/`, `remove-chat/` `{chat_id}` | | |
| POST `fcm/register/` `{token, device_name, call_ui?: "system"}`, `fcm/unregister/` `{token}`; `voip/register/`, `voip/unregister/` (iOS) | | register удаляет прочие токены пользователя |
| GET\|POST `notification-settings/` | `{mobile, web_push, telegram, bitrix}` | `{settings}` |

Упоминания `@логин` в группе (и по WS, и через `send-message`) — отдельный Web Push упомянутому.

**Альбомы.** Фото/видео пачки (до 10) шлются по очереди отдельными `send-message`, у всех один
`album_id` (строка 8–32 символа `[A-Za-z0-9_-]`, генерирует клиент; кривой сервер молча игнорирует),
подпись — в `content` **первого**. Клиент склеивает в один пузырь подряд идущие сообщения одного
автора с одним `album_id`. Сайт показывает их по отдельности. Получателю `message_notification` по
первому — как обычно, по остальным — с `muted: true` (без звука и баннера), Telegram и FCM-push —
только по первому. Пересылка `album_id` исходного не переносит (можно передать свой).

**Стикеры.** `send-message` JSON `{sticker_id, receiver_id|chat_id, reply_to_message_id?, client_nonce?}` —
сообщение с файлом стикера (тот же объект хранилища, без копии), `is_sticker: true`, `content: ''`
(присланный текст отбрасывается), `width/height` — размер стикера. Пересланный стикер остаётся
стикером. В списки вложений (`chat-attachments`, «Медиа») стикеры не попадают. Превью в списке
чатов, ответах и push — «Стикер».

**GIF.** `send-message` JSON `{gif_id, receiver_id|chat_id, content?, …}` — сервер находит GIF в Tenor
по id, качает (только `https://*.tenor.com`, ≤ 10 МБ) и сохраняет как обычное фото: `type: image`,
имя `GIF.gif`, `width/height`, `preview_url: null` (показывать `url` — иначе пропадёт анимация),
`is_sticker: false`. Превью — «GIF».

**Архив.** Новое **входящее** достаёт чат из архива получателя, если чат у него не «без звука»
(своё сообщение и сообщения в заглушённом чате — не достают), по HTTP и по WS. Без `archived` в
`user-chats` архивные идут в общем списке (так берёт сайт); у каждого чата `is_archived`.
`folders/<id>/chats/` тоже несёт `is_archived`. Закреп и «без звука» архив не трогает.

**Сортировка `user-chats`:** закреплённые всегда первыми; дальше `activity` (по умолчанию) — по
последнему сообщению, `unread` — сначала с непрочитанными (внутри по активности), `name` — по
названию группы / имени собеседника («Избранное» — по этому слову), без учёта регистра. Порядок
стабилен между страницами (`limit/offset`), кэш 10 с — свой на каждое сочетание параметров.

**`client_nonce`** (необязательно, строка 8–64 символа `[A-Za-z0-9_-]`): если тот же пользователь
уже отправил сообщение с этим nonce за последние 10 минут, сервер ничего не создаёт и не рассылает,
а отвечает 200 тем же `{success, message}` для уже отправленного сообщения. Иначе — обычная
отправка, nonce запоминается после сохранения. Очередь отправки генерирует один nonce на текстовое
сообщение, хранит его в элементе очереди (переживает перезапуск) и шлёт тот же при каждом повторе.
Невалидный nonce сервер игнорирует (обычная отправка, без защиты от дубля).

`send-message` (как и отправка по сокету) сразу отмечает прочитанным тех, кто сейчас смотрит чат,
и шлёт отправителю `message_read {chat_id, user_id, message_id}` (по событию на читателя) — оно может
прийти **раньше** HTTP-ответа. Ошибки `send-message`: неверный JSON — 400, нет доступа к чату — 403,
чата/получателя нет — 404, всегда `{error}` (раньше часть давала 500); `chat_id` личного чата принимается.

Эндпоинты папок с несуществующей/чужой папкой (или чатом в `add-chat`/`remove-chat`) — 404
`{error}`. Чаты в `folders/<id>/chats/` и `available-chats/` несут `is_muted`, как в `user-chats`.

FCM-пуш: `notification{title,body}` + `data{chat_id, message_id, is_group, title, body, category:"message"}` (строки),
Android-канал `chatcom_messages`.

## WebSocket `wss://<host>/ws/messenger/<my_id>/`

Аутентификация — кука `sessionid` в рукопожатии; мобильный клиент шлёт ключ сессии заголовком
`X-ChatCom-Session` — сервер подставляет его вместо кук (`MobileSessionHeaderMiddleware`). Комната чата одна; после переподключения войти заново.

Клиент → сервер: `join_chat {chat_id, is_background?, mark_read?}` (входит в комнату и отмечает
прочитанным), `leave_chat`, `chat_presence {state: background|foreground}` (в фоне сервер шлёт push),
`send_message {chat_id?, receiver_id?, content, client_nonce?}` (без `chat_id` — по `receiver_id`, личный чат
создаётся, как в HTTP; `client_nonce` — те же правила, что в HTTP), `typing {chat_id, typing}`, `mark_read {chat_id}`,
`ping {timestamp}` → `pong` (каждые ≤30 с — иначе пользователь «не в сети»).

Сервер → клиент: `connection`, `chat_joined`, `pong`, `error {message, client_nonce?}` (неудачная отправка —
с эхом nonce), `message_sent {message_id, client_nonce?}`,
`new_message {message}` (только в комнате), `message_notification {message, muted?}` — **каждому участнику
чата, в том числе сидящему в его комнате и отправителю** (его другим устройствам): одно сообщение может
прийти дважды (`new_message` + `message_notification`, тот же словарь) — склеивать по `message.id`.
`muted: true` — без звука, вибрации и баннера, только строка списка (и лента открытого чата): чат у вас
«без звука», вы смотрите этот чат, сообщение тихое (`is_silent`), хвост альбома или оно ваше; push по
нему не приходит. `typing {chat_id,user_id,user_name,typing}`,
`message_read {chat_id, user_id, message_id?}` — `user_id` (кто прочитал) есть всегда; приходит только
в личный канал авторов прочитанного и самого читателя (его другие устройства: `user_id` = я → снять
счётчик непрочитанных чата), в комнату не идёт; ничего нового не прочитано — не приходит.
`message_edited {chat_id,message_id,content,edited_at}`, `message_revoked {chat_id,message_id}`,
`messages_timed_out {chat_id,message_ids}`, `message_reactions_updated {chat_id,message_id,reactions:[{emoji,count,reacted_user_ids}]}`,
`checklist_updated {chat_id, checklist_id, group_message_id, dm_message_id, dm_chat_id}` (карточку запросить: права у
каждого свои), `checklist_deleted {group_chat_id, group_message_id, dm_message_id, dm_chat_id}`,
`reaction_notification {chat_id, message_id, user_id, emoji, preview, created_at}` — автору сообщения: чат поднимается
с `preview`, `new_chat_created`, `group_chat_destroyed {chat_id}`,
`group_info_updated {chat_id, title, description, avatar_url, avatar_thumb_url}`,
`chat_typing {chat_id,user_id,user_name,typing}` — «печатает…» для списка чатов: приходит всем
участникам чата, кроме печатающего, где бы они ни были (у открывших чат — вместе с `typing`),
`presence {user_id, online, last_seen}` — всем подключённым при первом сокете пользователя
(`online:true, last_seen:null`) и при закрытии последнего (`online:false`, `last_seen` — строка как в
API: «N мин. назад», …, а сразу после выхода — «только что»). Своё событие не приходит.

Приложение (`chats.ts`, `ChatView.tsx`): список чатов не задваивает непрочитанные (`lastSeenId`),
лента берёт сообщение из любого из двух событий и второе пропускает (`fresh`); `message_read` от себя
галочки не трогает, в группе галочки своих — по `group-own-read-state/` (прочитали все), в личном —
по событию. Тихое своё сообщение в чат, которого нет в списке, перезагружает список (новый чат с
другого устройства). Баннеров о сообщениях приложение само не показывает — только FCM-пуши сервера,
которые смотрящему чат и отправителю не уходят.

Начальный статус — из `status`/`last_seen` в списках и профилях (онлайн = активность за последние
5 минут, поэтому API ещё до 5 минут может считать «в сети» того, кто уже прислал `presence` offline —
верить последнему событию).

## Звонки и конференции LiveKit (`messenger/calls_api.py`)

Звонки: медиа через сервер LiveKit (`@livekit/react-native` / `livekit-client`), сервер
только выдаёт токен и ведёт состояние. Старых p2p-звонков (`ws/audio/`, `webrtc-config/`) больше нет.
Все пути — `/messenger/api/calls/…`, подпись HMAC и `X-ChatCom-Session` как у остальных.
Звонки не настроены (`LIVEKIT_URL/KEY/SECRET` пусты) → **503** `{error:"Звонки не настроены"}` на
всём, кроме `config/`. Ошибки — `{error}` с кодом 400/403/404/409.

**Объект `call`** (в ответах и событиях одинаковый; даты — UTC `…Z` или **`null`**, не пустая строка):
`{id (uuid-строка), kind: direct|group|conference, title, chat_id|null, video, status, created_by:{id,name,avatar_thumb_url},
participants:[{id,name,avatar_thumb_url,state,role: host|member}], my_state, created_at, started_at, ended_at,
duration (сек, только у завершённого, иначе null), scheduled_at, join_url}` — `join_url` — абсолютная
ссылка на страницу звонка на сайте (`/messenger/calls/<id>/`).
`status`: `scheduled` (конференция на будущее) → `ringing` (личный вызов) → `active` → `ended | missed | declined | cancelled`.
Участник `state`: `invited | joined | left | declined | missed`. `my_state` — моё (null, если я не участник).

Ответ с токеном: `{call, token, url}` — `url` (wss сервера LiveKit) и `token` передать в
`room.connect(url, token)`; identity в комнате = `String(user.id)`, name = ФИО,
metadata = `{"avatar": avatar_thumb_url}` (относительный путь — дописать хост). Токен живёт 6 ч.

- `GET config/` → `{enabled, url}` — показывать ли кнопки звонков.
- `POST start/ {user_id | chat_id, video}` → `{call, token, url}`. `user_id` (или `chat_id` личного
  чата) — личный: `ringing`, звонящий сразу входит в комнату и ждёт. Уже есть идущий/звонящий личный
  звонок этой пары — отдаётся он (встречный вызов = ответ). Абонент в другом идущем звонке →
  **409** `Абонент занят`. `chat_id` группы — групповой (`active`, звонят все участники группы);
  в группе уже идёт звонок — присоединяет к нему.
- `POST <id>/accept/` и `POST <id>/join/` — одно действие → `{call, token, url}`: ответить на вызов,
  войти в групповой/конференцию, вернуться в идущий звонок после обрыва. В групповой может войти
  любой участник группы. Чужой — 403, завершённый — 409.
- `POST <id>/decline/`, `<id>/cancel/`, `<id>/leave/` — одно действие → `{call}`, смысл по состоянию:
  приглашённый — отклонил (личный звонок от этого заканчивается `declined`, групповой — нет);
  звонящий до ответа — `cancelled` (вызываемым — `missed`); в звонке — вышел (личный заканчивается
  `ended`, групповой/конференция — когда в комнате никого не осталось). Повтор безопасен.
- `POST <id>/end/` → `{call}` — завершить для всех (только организатор, иначе 403).
- `GET <id>/` → `{call}`.
- `GET history/?limit=30&offset=0` (limit ≤ 100) → `{calls:[call], has_more}` — новые сверху,
  все звонки, где я участник (моя роль в нём — `my_state`: `missed` = пропущенный).
- `GET conferences/` → `{conferences:[call]}` — `kind=conference`, `scheduled|active`, где я
  организатор или приглашён (сначала начатые без даты, дальше по `scheduled_at`).
- `POST conferences/ {title, user_ids:[int], scheduled_at?: ISO|null, video?: true}` → `{call}`:
  `scheduled_at` в будущем — `scheduled` (приглашённым обычное уведомление, без звонилки), иначе
  `active` (приглашённым звонит). Организатор — `role: host`, `my_state: invited`; в комнату входит
  через `join/`. Первый вход в запланированную делает её `active` и звонит приглашённым.
- `POST <id>/invite/ {user_ids}` → `{call}` — добавить людей в групповой/конференцию (в личный —
  400); новым приходит `call_incoming` (в запланированную — уведомление).

**События сокета мессенджера** (`ws/messenger/`, приходят на все устройства пользователя, `{type, call}`;
`call.my_state` — уже ваш): `call_incoming` — вам звонят (звонящему не приходит);
`call_updated` — любая смена состояния звонка, где вы участник; `call_ended` — звонок окончен.
**Звонилку гасить**, когда пришло `call_updated`/`call_ended` этого звонка с `my_state !== 'invited'`
или `status` не `ringing|active` (ответили/отклонили на другом устройстве, отменили, истекло).
Вызов звонит `CALL_RING_TIMEOUT` (45 с): потом личный — `missed`, у приглашённых в групповой/конференцию
`my_state` → `missed`, а звонок идёт дальше (войти можно `join/`).

**FCM (Android):**
- входящий: `notification {title: "Входящий звонок" | "Видеозвонок", body: "<имя> звонит вам" |
  "<имя> звонит в «<группа>»" | название конференции}`, `android.priority=high`, `ttl` = время вызова,
  канал **`chatcom_calls`**, тег **`call_<id>`**, `data {type:"call", call_id, kind, video:"1"|"0", caller_name, title, body}`;
- пропущенный/отменённый: тем же тегом (заменяет звонилку в шторке) `{title:"Пропущенный звонок",
  body:"<имя>"}`, канал `chatcom_messages`, `data {type:"call_missed", call_id, title, body}`;
- ответили/отклонили на другом устройстве: тихий data-only `{type:"call_cancel", call_id}` — убрать
  уведомление `call_<id>` и звонилку;
- запланированная конференция: `{title:"Конференция запланирована", body:"«<название>» — дд.мм чч:мм"}`,
  канал `chatcom_messages`, тег `call_<id>`, `data {type:"conference", call_id, title, body}`.

### Чат звонка и гости (`messenger/call_room.py`)

Только групповой звонок и конференция. GET `calls/<id>/chat/` → `{messages:[{id,text,created_at,author:{id,identity,name,guest}}]}`,
POST `{text}` (≤2000) → `{message}`. Сервер другим не рассылает: отправитель шлёт `{"m": message}` каналом данных
LiveKit, topic `chat`, reliable; имя автора у получателя — из LiveKit, а не из присланного.
Организатору конференции: GET `calls/<id>/guests/` → `{link, guests:[{id,name,state: waiting|admitted|denied,since}]}`
(событий нет — опрос), POST `calls/<id>/guests/<gid>/admit|deny/`; `deny` впущенному — удалить. В комнате гость —
участник с identity `guest-<gid>`.

### Системный экран звонка (CallKit / Android Telecom)

Приложение (с версии 1.1.0, `src/lib/syscall.native.ts`, библиотека `expo-callkit-telecom`) показывает
входящий как обычный звонок телефона: на заблокированном экране — полноэкранный вызов с именем
звонящего, «Аудиозвонок ChatCom» / «Видеозвонок ChatCom», кнопки «Принять» / «Отклонить». Исходящие и
вход в групповой звонок тоже идут через систему (иначе на iOS нет звука). Работает и когда приложение
свёрнуто или убито (сервер: `messenger/push_utils.py` `_send_call_system_fcm` / `_send_call_voip`,
`messenger/apns_voip.py`, `calls_api.decline_push_api`).

**Android — FCM, только токенам с `call_ui: "system"`** (`fcm/register/` `{token, device_name, call_ui}`;
старые сборки поле не шлют и получают прежний формат выше). Сообщения **data-only** (без `notification`:
иначе Android нарисует уведомление сам и код приложения не запустится), `android.priority=high`, значения —
строки:
- входящий: `{messageType:"incomingCall", incomingCall:"<JSON>"}`, где JSON —
  `{eventId, serverCallId:"<id звонка>", hasVideo, caller:{id:"<id звонящего>", displayName:"<имя или
  название группы/конференции>"}, metadata:{kind, decline_url}}`. `eventId` — уникален на пуш
  (повтор с тем же id отбрасывается);
- снять звонилку (ответили/отклонили на другом устройстве, отменили, не взяли):
  `{messageType:"callEnded", callEnded:"<JSON>"}`, JSON — `{eventId, serverCallId, reason:
  "answeredElsewhere"|"declinedElsewhere"|"remoteEnded"|"unanswered"}`. Заменяет `call_cancel`; после
  него, как и раньше, обычное «Пропущенный звонок».
- `decline_url` — подписанная ссылка `https://<домен>/messenger/api/calls/<id>/decline-push/<токен>/`
  (POST без сессии и CSRF, живёт время вызова + 2 мин; отклоняет, только пока вы `invited`, иначе `{success:true}` без изменений): «Отклонить» на убитом приложении шлёт её из нативного
  приёмника (`modules/chatcom-call-decline`), не открывая приложение; JS тоже шлёт её первой —
  на заблокированном iPhone кука сессии из хранилища недоступна.

**iOS — VoIP-пуш через APNs (PushKit), не FCM**:
- `POST voip/register/` `{token, device_name}`, `voip/unregister/` `{token}` — токен PushKit;
- пуш: `apns-push-type: voip`, `apns-topic: ru.bytegate.chatcom.voip`, `apns-priority: 10`,
  `apns-expiration` = конец вызова, тело `{"incomingCall": {…тот же объект, что в FCM, но объектом, не
  строкой…}}`. iOS требует показать звонок на **каждый** VoIP-пуш, поэтому «снять звонилку» VoIP-пушем
  не шлют: открытое пушем приложение узнаёт об ответе на другом устройстве по сокету.

«Принять» открывает приложение прямо в звонок (`accept/`, затем LiveKit); «Отклонить» — `decline/`
(или `decline_url`).
