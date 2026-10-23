import { useLocalSearchParams } from 'expo-router';
import { ChatView, type ChatParams } from '@/components/ChatView';

export default function ChatScreen() {
  const params = useLocalSearchParams<ChatParams>();
  // Свой экземпляр на каждый чат: если навигация переиспользует экран с новыми параметрами,
  // лента и кэш прошлого чата не смешаются с новым. msg в ключ не входит — переход
  // к сообщению внутри того же чата не должен перемонтировать переписку.
  return <ChatView key={`${params.id}:${params.user ?? ''}`} params={params} />;
}
