import { router, type Href } from 'expo-router';

// navigate, а не push: повторное нажатие (или пуш о чате, который уже открыт) не кладёт
// в стек второй такой же экран — expo-router переиспользует верхний с теми же параметрами.
export const go = (href: Href) => router.navigate(href);
/** msg — сразу к этому сообщению (из поиска по всем чатам). */
export const openChat = (id: number, msg?: number) =>
  go({ pathname: '/chat/[id]', params: msg ? { id: String(id), msg: String(msg) } : { id: String(id) } });
/** Личный чат по id собеседника: сервер найдёт или создаст его (chat-data/<user_id>).
 *  id — «u<собеседник>», а не просто «u»: navigate сравнивает экраны по пути, и с общим «u»
 *  личка с другим человеком заняла бы место открытой, а «назад» её пропускал бы. ChatView при
 *  user на id не смотрит. */
export const openDm = (userId: number) => go({ pathname: '/chat/[id]', params: { id: `u${userId}`, user: String(userId) } });
export const openUser = (userId: number) => go({ pathname: '/user/[id]', params: { id: String(userId) } });
