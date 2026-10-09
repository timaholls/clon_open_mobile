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
7. **Сервер шлёт `group_member_added/removed`, `group_info_updated`, но у консьюмера нет обработчиков** —
   сокет закрывается (баг сервера), клиент переподключается.

## Подпись (chatgpt_app/mobile_client_auth.py)

```
X-ChatCom-Client:    chatcom-android            (MOBILE_APP_CLIENT_ID)
X-ChatCom-Timestamp: unix-секунды, допуск ±300 с
X-ChatCom-Signature: hex(HMAC_SHA256(MOBILE_APP_API_SECRET, "{client}:{ts}:{METHOD}:{path}"))
```
`path` — без query-строки, со слешем на конце. Работает для `/api/login/`, `/api/captcha/`,
`/api/profile/`, `/logout/`, `/messenger/api/*`. Подпись — не аутентификация.

## Вход

- `GET /api/captcha/` → `{captcha_id, captcha_image (base64 PNG без data:), require_captcha}`.
  Капча включена всегда, одноразовая, 10 минут, 5 символов без учёта регистра.
- `POST /api/login/` (JSON) `{email, password, captcha, captcha_id}` →
  `{user:{id,username,email}, token, expires_at, session_key}` + кука `sessionid` (30 дней).
  `session_key` (= значение куки `sessionid`) отдаётся только подписанному клиенту — его
  шлём заголовком `X-ChatCom-Session` в рукопожатии WebSocket: в Expo Go сокет не берёт куки из хранилища fetch.
  Ошибки 400/401/403 `{error, require_captcha?, captcha_id?, captcha_image?}` — новую капчу показать.
- `POST /logout/` → 302 (HTML). Перед ним — `fcm/unregister`.
- `GET|POST /api/profile/` → `{id, username, email, full_name, departments[], avatar_letter, avatar_url}`;
  POST multipart: файл `avatar` (≤5 МБ) или `action=remove_avatar`.

## Объекты

**Message** (messenger/message_format.py):
`{id, content, sender_id, sender_name, created_at, edited_at|null, is_own, is_read, has_attachment,
attachment:{url,name,type}|null, reply_to:{id,sender_name,content}|null, is_revoked,
reactions:[{emoji,count,includes_me}], read_by_users?}`.
`type`: `image|video|audio|document|other|link|checklist`. В событиях сокета добавлены
`chat_id, chat_title, is_group`, а `is_own/is_read/includes_me` посчитаны **для отправителя**.

**ChatItem** (`user-chats`): `{id, is_group, unread_count, is_pinned, is_muted, other_user?,
title?, avatar_letter?, last_message:{content,created_at,is_own,has_attachment,attachment,own_is_read?}|null,
last_activity}`. У групп нет картинки-аватара, только буква.

**OtherUser**: `{id, name, username, department, avatar_letter, avatar_url, is_self, status:"Online"|"Offline", last_seen}`.

URL файлов — абсолютные S3 (публичные); без S3 — относительные `/media/...`.

## /messenger/api/

| Метод и путь | Тело / query | Ответ |
|---|---|---|
| GET `user-chats/` | `limit`(40), `offset`, `nocache=1` | `{chats, total, has_more}` |
| GET `chat-data/<user_id>/` | `page`, `per_page` | создаёт личный чат при необходимости; `{chat:{id,is_group,other_user,messages[],is_pinned}, pagination:{has_more}}` |
| GET `chat-data-by-id/<chat_id>/` | `page`, `per_page` | то же + у групп `title, members_count, avatar_letter, my_group_role` |
| GET `chat-messages/<chat_id>/` | `per_page` | `{messages (по возрастанию), has_more}` — последние |
| GET `load-older-messages/<chat_id>/` | `before_message_id`, `per_page` | `{messages, has_more}` |
| GET `chat-messages/<chat_id>/search/` | `q` (≥2) | `{messages}` новые первыми, ≤80 |
| POST `send-message/` | JSON `{receiver_id|chat_id, content, reply_to_message_id, forward_from_message_id}` или multipart с файлом `attachment` | `{message}` |
| POST `message/<id>/edit/` | `{content}` (свои, без вложения) | `{message}` |
| POST `message/<id>/delete-for-me/` | — | `{success}` |
| POST `message/<id>/delete-for-everyone/` | — (свои, в течение часа) | `{success}` |
| POST `message/<id>/reaction/` | `{emoji}` (то же/пусто — снять) | `{reactions}` |
| GET `message/<id>/download/` | — | файл с исходным именем |
| POST `mark-messages-read/<chat_id>/` | — | `{marked_count}` |
| GET `group-own-read-state/<chat_id>/` | — | `{statuses:{msg_id:bool}}` |
| POST `chat/<chat_id>/pin/` | — (переключает) | `{is_pinned}` |
| POST `mute-chat/<chat_id>/` | `{mute: bool}` | `{is_muted}` |
| GET `search-users/` | `q` (≥2) | `{users[], chats[]}` |
| GET `all-users/` | — | `{users:[{id,full_name,username,department,avatar_letter,avatar_url}]}` |
| GET `user-profile/<user_id>/` | — | `{…, activity_label, dm_chat_id, shared_groups}` |
| POST `create-group/` | `{title, description, participants:[ids]}` | `{chat:{id,…}}` |
| GET `group-members/<chat_id>/` | — | `{members[], current_user_role, chat_title, chat_description}` |
| POST `add-group-member/<id>/`, `remove-group-member/<id>/` | `{user_id}` | `{success}` |
| POST `set-member-role/<id>/` | `{user_id, role: admin|member}` (создатель) | `{role}` |
| POST `leave-group/<id>/`, `destroy-group-for-everyone/<id>/` | — | `{success}` |
| POST `update-group-info/<id>/` | `{title?, description?}` | `{title, description}` |
| GET `chat-attachments/<user_id>/`, `group-chat-attachments/<chat_id>/` | — | `{attachments:[{id,url,name,type,created_at,sender_name}]}` (без аудио) |
| POST `delete-chat/<id>/` | — | скрыть у себя (вернётся с новым сообщением) |
| POST `delete-chat-history/<id>/` | — | очистить у себя |
| GET `folders/`; POST `folders/create/`, `folders/<id>/update/` `{name}`, `folders/<id>/delete/` | | `{folders}` / `{folder}` |
| GET `folders/<id>/chats/`, `folders/<id>/available-chats/`; POST `folders/<id>/add-chat/`, `remove-chat/` `{chat_id}` | | |
| POST `fcm/register/` `{token, device_name}`, `fcm/unregister/` `{token}` | | register удаляет прочие токены пользователя |
| GET\|POST `notification-settings/` | `{mobile, web_push, telegram, bitrix}` | `{settings}` |

FCM-пуш: `notification{title,body}` + `data{chat_id, message_id, is_group, title, body}` (строки),
Android-канал `chatcom_messages`.

## WebSocket `wss://<host>/ws/messenger/<my_id>/`

Аутентификация — кука `sessionid` в рукопожатии; мобильный клиент шлёт ключ сессии заголовком
`X-ChatCom-Session` — сервер подставляет его вместо кук (`MobileSessionHeaderMiddleware`). Комната чата одна; после переподключения войти заново.

Клиент → сервер: `join_chat {chat_id, is_background?, mark_read?}` (входит в комнату и отмечает
прочитанным), `leave_chat`, `chat_presence {state: background|foreground}` (в фоне сервер шлёт push),
`send_message {chat_id, content, receiver_id}`, `typing {chat_id, typing}`, `mark_read {chat_id}`,
`ping {timestamp}` → `pong` (каждые ≤30 с — иначе пользователь «не в сети»).

Сервер → клиент: `connection`, `chat_joined`, `pong`, `error`, `message_sent`,
`new_message {message}` (только в комнате), `message_notification {message}` (если вы **не** в комнате
этого чата), `typing {chat_id,user_id,user_name,typing}`, `message_read {chat_id, user_id? | message_id?}`,
`message_edited {chat_id,message_id,content,edited_at}`, `message_revoked {chat_id,message_id}`,
`messages_timed_out {chat_id,message_ids}`, `message_reactions_updated {chat_id,message_id,reactions:[{emoji,count,reacted_user_ids}]}`,
`new_chat_created`, `group_chat_destroyed {chat_id}`.

Событий «онлайн/офлайн» нет: статус — опросом (`status`/`last_seen` в списках и профилях;
онлайн = активность за последние 5 минут).
