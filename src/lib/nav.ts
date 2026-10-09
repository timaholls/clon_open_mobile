import { router } from 'expo-router';

export const openChat = (id: number) => router.push({ pathname: '/chat/[id]', params: { id: String(id) } });
/** Личный чат по id собеседника: сервер найдёт или создаст его (chat-data/<user_id>). */
export const openDm = (userId: number) => router.push({ pathname: '/chat/[id]', params: { id: 'u', user: String(userId) } });
export const openUser = (userId: number) => router.push({ pathname: '/user/[id]', params: { id: String(userId) } });
