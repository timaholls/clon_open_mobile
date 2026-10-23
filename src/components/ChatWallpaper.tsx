import { Image } from 'expo-image';
import { Paths } from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSettings } from '@/lib/settings';
import { useIsDark } from '@/lib/theme';

type Grad = readonly [string, string, ...string[]];
/** Узор поверх градиента: CSS-фон (rgb — акцент темы). */
type Pattern = (rgb: string) => { image: string; size?: string };

export type WallpaperPreset = { id: string; label: string; light: Grad; dark: Grad; diagonal?: boolean; pattern?: Pattern };

// Фоны не спорят с пузырями: входящие белые (светлая) / #1e2a24 (тёмная), поэтому всё приглушённое и зелёное.
export const WALLPAPERS: WallpaperPreset[] = [
  { id: 'mint', label: 'Мята', light: ['#e4f2e9', '#cde6d6'], dark: ['#0f1b15', '#0b231a'] },
  { id: 'aurora', label: 'Аврора', light: ['#d8f0e2', '#d2ebe8', '#e6efd4'], dark: ['#0b2016', '#0b1d22', '#151f0e'], diagonal: true },
  { id: 'sage', label: 'Шалфей', light: ['#e9ede6', '#d6dfd2'], dark: ['#151a16', '#1b221c'] },
  { id: 'lagoon', label: 'Лагуна', light: ['#dcefec', '#c6e3dd'], dark: ['#0a1d1b', '#0c2725'], diagonal: true },
  {
    id: 'dots',
    label: 'Точки',
    light: ['#e8f1eb', '#dde9e1'],
    dark: ['#0e1813', '#0c1c15'],
    pattern: (rgb) => ({ image: `radial-gradient(circle, rgba(${rgb},0.16) 1.5px, transparent 2px)`, size: '20px 20px' }),
  },
  {
    id: 'grid',
    label: 'Сетка',
    light: ['#eaf2ec', '#e0ebe4'],
    dark: ['#0e1713', '#0d1a14'],
    pattern: (rgb) => ({
      image: `linear-gradient(rgba(${rgb},0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(${rgb},0.07) 1px, transparent 1px)`,
      size: '28px 28px, 28px 28px',
    }),
  },
  {
    id: 'glow',
    label: 'Сияние',
    light: ['#eef4f0', '#e6efe9'],
    dark: ['#0c1410', '#0d1612'],
    pattern: (rgb) => ({
      image: `radial-gradient(circle at 15% 20%, rgba(${rgb},0.2), transparent 55%), radial-gradient(circle at 85% 80%, rgba(20,184,166,0.16), transparent 50%)`,
    }),
  },
  {
    id: 'stripes',
    label: 'Полосы',
    light: ['#e7f0ea', '#dbe8df'],
    dark: ['#0e1813', '#0c1a14'],
    pattern: (rgb) => {
      const s = `rgba(${rgb},0.06)`;
      return { image: `linear-gradient(135deg, ${s} 25%, transparent 25%, transparent 50%, ${s} 50%, ${s} 75%, transparent 75%)`, size: '24px 24px' };
    },
  },
];

// Узоры — CSS-фон одного View, а не сотни точек-вью: дёшево и на native (RN 0.86, New Architecture),
// и в браузере. В react-native-web свойство без префикса, на native — experimental_*.
const cssBackground = ({ image, size }: { image: string; size?: string }): ViewStyle =>
  Platform.OS === 'web'
    ? ({ backgroundImage: image, backgroundSize: size } as object as ViewStyle)
    : { experimental_backgroundImage: image, experimental_backgroundSize: size };

/** Фон по выбору: для превью в настройках (тема и выбор — явно) и для ChatWallpaper. */
export function WallpaperFill({ id, uri, dark, style }: { id: string; uri?: string; dark: boolean; style?: StyleProp<ViewStyle> }) {
  const fill = [StyleSheet.absoluteFill, styles.passive, style];
  if (id === 'custom') {
    if (!uri) return null;
    // своё фото хранится именем файла в документах (путь к ним на iOS меняется с обновлением);
    // data: — браузер, file:// — сохранённое старой версией
    const src = /^(data|file|https?):/.test(uri) ? uri : `${Paths.document.uri.replace(/\/?$/, '/')}${uri}`;
    return (
      <View style={fill}>
        <Image source={{ uri: src }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
        {/* в тёмной теме фото приглушаем — иначе светлые снимки спорят с тёмными пузырями */}
        {dark ? <View style={[StyleSheet.absoluteFill, styles.dim]} /> : null}
      </View>
    );
  }
  const p = WALLPAPERS.find((w) => w.id === id);
  if (!p) return null;
  return (
    <View style={fill}>
      <LinearGradient colors={dark ? p.dark : p.light} start={{ x: 0, y: 0 }} end={p.diagonal ? { x: 1, y: 1 } : { x: 0, y: 1 }} style={StyleSheet.absoluteFill} />
      {p.pattern ? <View style={[StyleSheet.absoluteFill, cssBackground(p.pattern(dark ? '34,197,94' : '21,128,61'))]} /> : null}
    </View>
  );
}

/** Выбранный в «Оформлении» фон чата: absolute на весь родитель, касания не перехватывает. */
export function ChatWallpaper({ style }: { style?: StyleProp<ViewStyle> }) {
  const { wallpaper, wallpaperUri } = useSettings();
  const dark = useIsDark();
  if (wallpaper === 'none') return null;
  return <WallpaperFill id={wallpaper} uri={wallpaperUri} dark={dark} style={style} />;
}

const styles = StyleSheet.create({
  passive: { pointerEvents: 'none' },
  dim: { backgroundColor: 'rgba(0,0,0,0.3)' },
});
