import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// В браузере SecureStore нет (модуль пустой) — там localStorage. Веб нужен только для проверки
// интерфейса на тестовом сервере, поэтому незашифрованное хранение там допустимо.
const web = Platform.OS === 'web';

export const getItem = async (key: string): Promise<string | null> =>
  web ? localStorage.getItem(key) : SecureStore.getItemAsync(key);

export const setItem = async (key: string, value: string): Promise<void> =>
  web ? localStorage.setItem(key, value) : SecureStore.setItemAsync(key, value);

export const deleteItem = async (key: string): Promise<void> =>
  web ? localStorage.removeItem(key) : SecureStore.deleteItemAsync(key);
