import { Alert, Platform, type AlertButton } from 'react-native';

// В react-native-web Alert.alert — пустышка: подтверждения «Удалить», «Выйти» и выбор из
// нескольких вариантов молча не срабатывали. Веб — только для проверки интерфейса, поэтому
// хватает системных диалогов браузера: одна кнопка — alert, две — confirm, больше — prompt
// с номером варианта.
if (Platform.OS === 'web') {
  Alert.alert = (title: string, message?: string, buttons?: AlertButton[]) => {
    const text = [title, message].filter(Boolean).join('\n\n');
    const list = buttons?.length ? buttons : [{ text: 'OK' }];
    const cancel = list.find((b) => b.style === 'cancel');
    const rest = list.filter((b) => b !== cancel);
    let picked: AlertButton | undefined;
    if (list.length === 1) {
      window.alert(text);
      picked = list[0];
    } else if (rest.length === 1) {
      picked = window.confirm(text) ? rest[0] : cancel;
    } else {
      const n = Number(window.prompt(`${text}\n\n${rest.map((b, i) => `${i + 1} — ${b.text}`).join('\n')}`, '1'));
      picked = rest[n - 1] ?? cancel;
    }
    picked?.onPress?.();
  };
}
