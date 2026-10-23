import { Ionicons } from '@expo/vector-icons';
import { Image, type ImageProps } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { socket } from '@/lib/ws';

/**
 * Картинка с запасными адресами: миниатюра → оригинал. Не загрузилось ничего — `fallback`
 * (у аватара — кружок с буквой) или иконка, а не пустое место; причина пишется в лог Metro.
 */
export function NetImage({
  uris,
  fallback,
  ...props
}: Omit<ImageProps, 'source'> & { uris: (string | null | undefined)[]; fallback?: ReactNode }) {
  const list = uris.filter((u): u is string => !!u);
  const key = list.join('|');
  // номер упавшего адреса хранится вместе с набором адресов: пришли другие адреса — снова с первого
  const [failed, setFailed] = useState({ key, i: 0 });
  const i = failed.key === key ? failed.i : 0;
  const uri = list[i];

  // упало всё (обычно — не было сети): сокет снова на связи — пробуем с начала. Иначе заглушка
  // оставалась до перезапуска: списки перезагружаются с теми же адресами.
  // ponytail: повтор только по переподключению сокета; таймер — если S3 будет отдавать сбои при живом сокете
  useEffect(() => {
    if (uri || !key) return;
    return socket.subscribe((e) => {
      if (e.type === '_status' && e.online) setFailed({ key, i: 0 });
    });
  }, [uri, key]);

  if (!uri) {
    if (fallback) return <>{fallback}</>;
    return (
      <View style={[props.style as any, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#8883' }]}>
        <Ionicons name="image-outline" size={26} color="#8889" />
      </View>
    );
  }
  return (
    <Image
      {...props}
      source={{ uri }}
      onError={(e) => {
        console.warn('[image]', uri, e.error);
        // не n + 1: повторный onError того же адреса не должен перескочить через запасной
        setFailed({ key, i: i + 1 });
      }}
    />
  );
}
