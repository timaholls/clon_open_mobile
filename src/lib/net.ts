import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useSyncExternalStore } from 'react';
import { socket } from './ws';

// «Есть ли сеть» — по NetInfo (в браузере это navigator.onLine), а не по сокету: сокет лежит и
// когда упал сервер, а режим «только чтение» — про телефон без сети.
// Нет подключения вовсе — офлайн. «Интернет недоступен» — офлайн, только если и сокет закрыт:
// проверка доступности ходит на чужой адрес и может ошибаться, а живой сокет — сеть точно есть.
// Неизвестно (null, первые мгновения после старта) — считаем, что сеть есть: не мигаем плашкой.
let connected = true;
let reachable = true;
let sockOpen = false;
let online = true;
let started = false;
const subs = new Set<(online: boolean) => void>();

function recalc() {
  const next = connected && (reachable || sockOpen);
  if (next === online) return;
  online = next;
  subs.forEach((f) => f(online));
}

function onNet(s: NetInfoState) {
  connected = s.isConnected !== false;
  reachable = s.isInternetReachable !== false;
  recalc();
}

// Лениво: модуль импортируют и тесты, где нативного NetInfo нет.
function start() {
  if (started) return;
  started = true;
  try {
    NetInfo.addEventListener(onNet);
  } catch {}
  sockOpen = socket.isOpen();
  socket.subscribe((e) => {
    if (e.type !== '_status') return;
    sockOpen = e.online;
    recalc();
  });
}

export function isOnline() {
  start();
  return online;
}

export function subscribeOnline(fn: (online: boolean) => void) {
  start();
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export const useOnline = () => useSyncExternalStore(subscribeOnline, isOnline);
