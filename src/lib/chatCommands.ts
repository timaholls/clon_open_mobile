/**
 * Команды открытому чату с экранов профиля и группы («поиск», «история очищена»…): экран чата
 * остаётся в стеке под профилем и подписан на них. Чата под профилем нет — команда никому не нужна.
 */
export type ChatCommand =
  | { chatId: number; type: 'search' }
  | { chatId: number; type: 'cleared' }
  | { chatId: number; type: 'muted'; muted: boolean }
  | { chatId: number; type: 'autoDelete'; value: string };

const subs = new Set<(c: ChatCommand) => void>();

export const sendChatCommand = (c: ChatCommand) => subs.forEach((f) => f(c));

export function onChatCommand(f: (c: ChatCommand) => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
