import { AppState, Platform } from 'react-native';
import { getSessionId } from './auth';
import { getServer } from './settings';

// Правила те же, что у веб-клиента (static/js/script_messenger.js), они там уже стреляли:
//  - реконнект без лимита попыток (задержка до 30 с);
//  - живость — по pong, а не по readyState: NAT рвёт TCP без close-фрейма;
//  - после обрыва события могли потеряться → подписчики получают 'resync' и добирают по HTTP;
//  - комната чата одна; после переподключения в неё нужно войти заново.

type Listener = (event: any) => void;

const PING_EVERY = 25_000;
const PONG_TIMEOUT = 65_000;

class MessengerSocket {
  private ws: WebSocket | null = null;
  private userId: number | null = null;
  private listeners = new Set<Listener>();
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastPongAt = 0;
  private dropped = false;
  private room: number | null = null;
  private stopped = true;

  constructor() {
    AppState.addEventListener('change', (state) => {
      if (!this.userId) return;
      if (state === 'active') {
        // В фоне ОС замораживает приложение — события могли не дойти даже при «живом» сокете.
        if (this.isOpen()) {
          this.send({ type: 'ping', timestamp: Date.now() });
          if (this.room) {
            // chat_presence прочитанным не отмечает, а в фоне сервер новые сообщения не читал
            this.send({ type: 'chat_presence', state: 'foreground' });
            this.send({ type: 'mark_read', chat_id: this.room });
            this.emit({ type: 'message_read', chat_id: this.room, user_id: this.userId });
          }
          this.emit({ type: 'resync' });
        } else {
          this.reconnectNow();
        }
      } else if (this.room) {
        this.send({ type: 'chat_presence', state: 'background' }); // иначе сервер не шлёт push
      }
    });
  }

  start(userId: number) {
    if (this.userId === userId && !this.stopped) return;
    this.stop();
    this.userId = userId;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.userId = null;
    this.room = null;
    this.clearTimers();
    this.ws?.close();
    this.ws = null;
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** false — сокет недоступен, вызывающий должен уйти на HTTP. */
  send(data: object): boolean {
    if (!this.isOpen()) return false;
    try {
      this.ws!.send(JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  joinChat(chatId: number) {
    this.room = chatId;
    this.sendJoin();
  }

  /** Из фона — без «смотрю чат»: иначе сервер глушит push и отмечает непрочитанное прочитанным. */
  private sendJoin() {
    if (!this.room) return;
    const background = AppState.currentState !== 'active';
    this.send({ type: 'join_chat', chat_id: this.room, is_background: background, mark_read: !background });
  }

  leaveChat(chatId: number) {
    if (this.room !== chatId) return;
    this.room = null;
    this.send({ type: 'leave_chat' });
  }

  private connect() {
    if (this.stopped || !this.userId) return;
    const url = `${getServer().replace(/^http/, 'ws')}/ws/messenger/${this.userId}/`;
    const sid = getSessionId();
    // Не Cookie: React Native на Android сам ставит первым Cookie из своего хранилища, а сервер
    // читает только первый. Ключ идёт своим заголовком, сервер подставляет его вместо кук
    // (MobileSessionHeaderMiddleware в chatgpt_app/mobile_client_auth.py).
    // В браузере у WebSocket нет заголовков — сессионную куку он отправит сам.
    const ws =
      Platform.OS === 'web'
        ? new WebSocket(url)
        : (new (WebSocket as any)(url, null, sid ? { headers: { 'X-ChatCom-Session': sid } } : undefined) as WebSocket);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.lastPongAt = Date.now();
      this.sendJoin();
      if (this.dropped) {
        this.dropped = false;
        this.emit({ type: 'resync' });
      }
      this.emit({ type: '_status', online: true });
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.lastPongAt > PONG_TIMEOUT) {
          // мёртвый сокет — сразу новый: ws.close() на оборванном TCP (Android, OkHttp) до минуты
          // ждёт ответного close-фрейма, и только потом onclose переподключил бы
          this.reconnectNow();
          return;
        }
        this.send({ type: 'ping', timestamp: Date.now() });
      }, PING_EVERY);
    };

    ws.onmessage = (e) => {
      let data: any;
      try {
        data = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (data.type === 'pong') this.lastPongAt = Date.now();
      this.emit(data);
    };

    ws.onerror = () => {};
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.clearTimers();
      this.dropped = true;
      // код закрытия — для диагностики в плашке «Нет соединения»
      this.emit({ type: '_status', online: false, detail: `код ${e.code}${e.reason ? ` ${e.reason}` : ''}, сессия ${getSessionId() ? 'есть' : 'нет'}` });
      if (this.stopped) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.attempt++);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }

  private reconnectNow() {
    this.clearTimers();
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.dropped = true;
    this.attempt = 0;
    this.connect();
  }

  private clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.reconnectTimer = null;
    this.pingTimer = null;
  }

  private emit(event: any) {
    this.listeners.forEach((fn) => {
      try {
        fn(event);
      } catch {}
    });
  }
}

export const socket = new MessengerSocket();
