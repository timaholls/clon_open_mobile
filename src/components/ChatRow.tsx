import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { memo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Avatar, type IconName } from '@/components/ui';
import { plural, shortWhen } from '@/lib/format';
import { tap } from '@/lib/hooks';
import { useColors } from '@/lib/theme';
import type { ChatItem } from '@/lib/types';

// Открытой свайпом может быть одна строка (как в Telegram): начали тянуть другую — прежняя
// возвращается на место. Общая на «Чаты» и «Архив»: экран один на виду.
let openRow: SwipeableMethods | null = null;

/** Закрыть строку, открытую свайпом (список начали листать). */
export function closeOpenRow() {
  openRow?.close();
  openRow = null;
}

export const chatTitle = (c: ChatItem) => (c.is_group ? c.title || 'Группа' : c.other_user?.name || 'Чат');

export function ChatAvatar({ chat, size = 52 }: { chat: ChatItem; size?: number }) {
  const u = chat.other_user;
  if (u?.is_self) return <Avatar icon="bookmark" size={size} />;
  return (
    <Avatar
      size={size}
      url={chat.is_group ? chat.avatar_url : u?.avatar_url}
      thumb={chat.is_group ? chat.avatar_thumb_url : u?.avatar_thumb_url}
      letter={chat.is_group ? chat.avatar_letter : u?.avatar_letter}
      online={!chat.is_group && u?.status === 'Online'}
      seed={chat.id}
    />
  );
}

// Обработчики получают чат аргументом — тогда список передаёт одни и те же функции во все
// строки, и memo не перерисовывает весь список на каждое новое сообщение.
export type RowAction = 'read' | 'pin' | 'mute' | 'delete' | 'archive' | 'reply';

/** Кнопка под строкой при свайпе — круглая цветная с подписью, как в Telegram. */
/** mci — значок из MaterialCommunityIcons вместо Ionicons (закреп — тот же, что у закреплённой строки). */
/** progress — насколько вытянута строка (0…1): кнопки по очереди вырастают и проявляются за пальцем;
 *  order — 0 у ближней к строке, она появляется первой. */
function SwipeBtn({
  icon,
  mci,
  label,
  color,
  onPress,
  progress,
  order,
}: {
  icon?: IconName;
  mci?: 'pin' | 'pin-off';
  label: string;
  color: string;
  onPress: () => void;
  progress: SharedValue<number>;
  order: number;
}) {
  const c = useColors();
  const grow = useAnimatedStyle(() => {
    const p = interpolate(progress.get(), [order * 0.18, order * 0.18 + 0.55], [0, 1], Extrapolation.CLAMP);
    return { opacity: p, transform: [{ scale: 0.5 + p * 0.5 }] };
  });
  return (
    <Pressable onPress={onPress} style={styles.swipeBtn} accessibilityLabel={label}>
      <Animated.View style={[{ alignItems: 'center' }, grow]}>
        <View style={[styles.swipeCircle, { backgroundColor: color }]}>
          {mci ? <MaterialCommunityIcons name={mci} size={24} color="#fff" /> : <Ionicons name={icon!} size={22} color="#fff" />}
        </View>
        <Text style={{ color: c.textMuted, fontSize: 11, marginTop: 4 }} numberOfLines={1}>
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

export const ChatRow = memo(function ChatRow({
  chat,
  onOpen,
  onMenu,
  onAction,
  archived,
}: {
  chat: ChatItem;
  onOpen: (chat: ChatItem) => void;
  /** anchor не нужен: предпросмотр чата встаёт по центру */
  onMenu: (chat: ChatItem) => void;
  /** действия свайпом: вправо — прочитать/ответить/закрепить, влево — звук/архив/удалить */
  onAction?: (chat: ChatItem, a: RowAction) => void;
  /** строка на экране «Архив»: «Из архива» вместо «В архив» */
  archived?: boolean;
}) {
  const c = useColors();
  const swipe = useRef<SwipeableMethods>(null);
  const m = chat.last_message;
  const unread = chat.unread_count > 0;
  const act = (a: RowAction, close: () => void) => () => {
    close();
    onAction?.(chat, a);
  };
  return (
    <ReanimatedSwipeable
      ref={swipe}
      enabled={!!onAction}
      onSwipeableOpenStartDrag={() => {
        if (openRow && openRow !== swipe.current) openRow.close();
        openRow = swipe.current;
      }}
      onSwipeableClose={() => {
        if (openRow === swipe.current) openRow = null;
      }}
      friction={1.6}
      overshootLeft={false}
      overshootRight={false}
      leftThreshold={50}
      rightThreshold={50}
      renderLeftActions={(p, _t, sw) => (
        <View style={styles.swipeRow}>
          {/* ближняя к строке кнопка — последняя в ряду слева */}
          {unread ? <SwipeBtn icon="chatbubble" label="Прочитать" color="#6b7280" onPress={act('read', sw.close)} progress={p} order={2} /> : null}
          <SwipeBtn icon="arrow-undo" label="Ответить" color="#0e7490" onPress={act('reply', sw.close)} progress={p} order={1} />
          <SwipeBtn mci={chat.is_pinned ? 'pin-off' : 'pin'} label={chat.is_pinned ? 'Открепить' : 'Закрепить'} color={c.accentFill} onPress={act('pin', sw.close)} progress={p} order={0} />
        </View>
      )}
      renderRightActions={(p, _t, sw) => (
        <View style={styles.swipeRow}>
          <SwipeBtn
            icon={chat.is_muted ? 'volume-high' : 'volume-mute'}
            label={chat.is_muted ? 'Вкл. звук' : 'Без звука'}
            color="#b45309"
            onPress={act('mute', sw.close)}
            progress={p}
            order={0}
          />
          <SwipeBtn icon="archive" label={(archived ?? chat.is_archived) ? 'Из архива' : 'В архив'} color="#4b5563" onPress={act('archive', sw.close)} progress={p} order={1} />
          <SwipeBtn icon="trash" label="Удалить" color="#b91c1c" onPress={act('delete', sw.close)} progress={p} order={2} />
        </View>
      )}
    >
    <Pressable
      onPress={() => onOpen(chat)}
      onLongPress={() => {
        tap();
        onMenu(chat);
      }}
      // подсветка не вспыхивает при прокрутке; удержание по-прежнему 300 мс (100 + 200)
      unstable_pressDelay={100}
      delayLongPress={200}
      android_ripple={{ color: c.surface2 }}
      style={({ pressed }) => [chatRowStyle, { backgroundColor: pressed && Platform.OS === 'ios' ? c.surface2 : c.bg }]}
    >
      <ChatAvatar chat={chat} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.line}>
          {chat.is_group ? <Ionicons name="people" size={14} color={c.textMuted} /> : null}
          <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
            {chatTitle(chat)}
          </Text>
          {chat.is_muted ? <Ionicons name="volume-mute" size={14} color={c.textMuted} /> : null}
          <Text style={{ color: unread ? c.accent : c.textMuted, fontSize: 13, marginLeft: 'auto', fontVariant: ['tabular-nums'] }}>
            {shortWhen(m?.created_at || chat.last_activity)}
          </Text>
        </View>
        <View style={[styles.line, { marginTop: 4 }]}>
          {m?.is_own ? (
            <Ionicons name={m.own_is_read ? 'checkmark-done' : 'checkmark'} size={15} color={m.own_is_read ? c.accent : c.textMuted} />
          ) : null}
          {chat.typing ? (
            <Text style={{ flex: 1, color: c.accent, fontSize: 14 }} numberOfLines={1}>
              {chat.is_group ? `${chat.typing} печатает…` : 'печатает…'}
            </Text>
          ) : (
            <Text style={{ flex: 1, color: c.textMuted, fontSize: 15 }} numberOfLines={1}>
              {m ? `${m.is_own && chat.is_group ? 'Вы: ' : ''}${m.content || 'Вложение'}` : 'Нет сообщений'}
            </Text>
          )}
          {unread ? (
            <View style={[styles.badge, { backgroundColor: chat.is_muted ? c.textMuted : c.accentFill }]}>
              <Text style={styles.badgeText}>{chat.unread_count > 99 ? '99+' : chat.unread_count}</Text>
            </View>
          ) : chat.is_pinned ? (
            // закреп — справа во второй строке, как в Telegram; непрочитанные его вытесняют
            <MaterialCommunityIcons name="pin" size={16} color={c.textMuted} style={styles.pin} accessibilityLabel="Закреплён" />
          ) : null}
        </View>
      </View>
      <Separator />
    </Pressable>
    </ReanimatedSwipeable>
  );
});

/** Строка «Архив» над списком чатов, как в Telegram: сколько чатов и сколько из них с непрочитанными. */
export function ArchiveRow({ count, unread, onPress }: { count: number; unread: number; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      unstable_pressDelay={100}
      android_ripple={{ color: c.surface2 }}
      accessibilityRole="button"
      accessibilityLabel="Архив"
      style={({ pressed }) => [chatRowStyle, { backgroundColor: pressed && Platform.OS === 'ios' ? c.surface2 : c.bg }]}
    >
      <Avatar icon="archive" size={52} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.name, { color: c.text }]}>Архив</Text>
        <Text style={{ color: c.textMuted, fontSize: 14, marginTop: 4 }} numberOfLines={1}>
          {plural(count, 'чат', 'чата', 'чатов')}
        </Text>
      </View>
      {/* серый, как у заглушённых: архив не зовёт открыть его срочно */}
      {unread ? (
        <View style={[styles.badge, { backgroundColor: c.textMuted }]}>
          <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
      <Separator />
    </Pressable>
  );
}

/** Разделитель от текста, а не от края экрана (как в iOS): аватары стоят сплошной колонкой. */
function Separator() {
  const c = useColors();
  return <View style={[styles.sep, { backgroundColor: c.border }]} />;
}

/** Геометрия строки — её же повторяет скелетон списка (components/Skeleton). */
export const chatRowStyle = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
}).row;

const styles = StyleSheet.create({
  swipeRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  swipeBtn: { width: 76, alignItems: 'center', justifyContent: 'center' },
  swipeCircle: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 16.5, fontWeight: '600', letterSpacing: -0.2, flexShrink: 1 },
  sep: { position: 'absolute', left: 80, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  pin: { transform: [{ rotate: '45deg' }] },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
