import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { AudioBubble } from '@/components/media';
import { absUrl } from '@/lib/api';
import { timeOf } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';

type Props = {
  m: Message;
  showSender: boolean;
  highlighted?: boolean;
  onLongPress: (m: Message) => void;
  onOpenImage: (m: Message) => void;
  onOpenVideo: (m: Message) => void;
  onOpenFile: (m: Message) => void;
  onReplyPress: (id: number) => void;
  onReact: (m: Message, emoji: string) => void;
};

const URL_RE = /(https?:\/\/[^\s]+)/g;

function LinkedText({ text, color, linkColor }: { text: string; color: string; linkColor: string }) {
  const parts = text.split(URL_RE);
  return (
    <Text style={{ color, fontSize: 16, lineHeight: 22 }} selectable={false}>
      {parts.map((p, i) =>
        i % 2 ? (
          <Text key={i} style={{ color: linkColor, textDecorationLine: 'underline' }} onPress={() => Linking.openURL(p)}>
            {p}
          </Text>
        ) : (
          p
        ),
      )}
    </Text>
  );
}

export const MessageBubble = memo(function MessageBubble(p: Props) {
  const { m } = p;
  const c = useColors();
  const own = m.is_own;
  const bg = own ? c.bubbleOut : c.bubbleIn;
  const fg = own ? c.bubbleOutText : c.text;
  const muted = own ? (c.bubbleOutText === '#ffffff' ? 'rgba(255,255,255,0.7)' : 'rgba(15,42,28,0.6)') : c.textMuted;
  const a = m.attachment;
  const url = absUrl(a?.url);
  const isMedia = !m.is_revoked && (a?.type === 'image' || a?.type === 'video') && !!url;
  // неотправленное (id временный) — никаких действий, сервер его ещё не знает
  const longPress = () => !m.pending && p.onLongPress(m);
  const open = (fn: (m: Message) => void) => () => !m.pending && fn(m);

  const meta = (
    <View style={styles.meta}>
      {m.edited_at ? <Text style={[styles.metaText, { color: muted }]}>изм.</Text> : null}
      <Text style={[styles.metaText, { color: muted }]}>{timeOf(m.created_at)}</Text>
      {own ? (
        m.pending ? (
          <Ionicons name="time-outline" size={13} color={muted} />
        ) : (
          <Ionicons name={m.is_read ? 'checkmark-done' : 'checkmark'} size={15} color={m.is_read ? (c.bubbleOutText === '#ffffff' ? '#bbf7d0' : c.accentFill) : muted} />
        )
      ) : null}
    </View>
  );

  return (
    <View style={[styles.wrap, own ? styles.right : styles.left, p.highlighted && { backgroundColor: c.accent + '22' }]}>
      <Pressable
        onLongPress={longPress}
        delayLongPress={250}
        style={[
          styles.bubble,
          { backgroundColor: bg, borderColor: c.border },
          !own && styles.inBorder,
          isMedia && { padding: 4 },
          m.pending && { opacity: 0.75 },
        ]}
      >
        {p.showSender && !own ? (
          <Text style={[styles.sender, { color: c.accent }, isMedia && { margin: 6, marginBottom: 2 }]}>{m.sender_name}</Text>
        ) : null}

        {m.reply_to ? (
          <Pressable onPress={() => p.onReplyPress(m.reply_to!.id)} style={[styles.reply, { borderLeftColor: own ? fg : c.accent }, isMedia && { margin: 6 }]}>
            <Text style={{ color: own ? fg : c.accent, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
              {m.reply_to.sender_name}
            </Text>
            <Text style={{ color: muted, fontSize: 13 }} numberOfLines={1}>
              {m.reply_to.content}
            </Text>
          </Pressable>
        ) : null}

        {m.is_revoked ? (
          <Text style={{ color: muted, fontStyle: 'italic' }}>Сообщение удалено</Text>
        ) : (
          <>
            {a?.type === 'image' && url ? (
              <Pressable onPress={open(p.onOpenImage)} onLongPress={longPress}>
                <Image source={{ uri: url }} style={styles.media} contentFit="cover" transition={150} />
              </Pressable>
            ) : null}
            {a?.type === 'video' && url ? (
              <Pressable onPress={open(p.onOpenVideo)} onLongPress={longPress} style={[styles.media, styles.video]}>
                <Ionicons name="play-circle" size={56} color="#fff" />
                <Text style={styles.videoName} numberOfLines={1}>
                  {a.name}
                </Text>
              </Pressable>
            ) : null}
            {a?.type === 'audio' && url ? <AudioBubble url={url} color={own ? c.accentFill : c.accent} muted={muted} /> : null}
            {(a?.type === 'document' || a?.type === 'other') && url ? (
              <Pressable onPress={open(p.onOpenFile)} onLongPress={longPress} style={styles.file}>
                <View style={[styles.fileIcon, { backgroundColor: c.accentFill }]}>
                  <Ionicons name="document-text" size={22} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: fg, fontWeight: '600' }} numberOfLines={2}>
                    {a.name}
                  </Text>
                  <Text style={{ color: muted, fontSize: 12, marginTop: 2 }}>Нажмите, чтобы открыть</Text>
                </View>
              </Pressable>
            ) : null}
            {a?.type === 'checklist' ? <Text style={{ color: muted, fontStyle: 'italic' }}>Чек-лист — откройте на сайте</Text> : null}
            {m.content ? (
              <View style={isMedia ? { paddingHorizontal: 8, paddingTop: 6 } : undefined}>
                <LinkedText text={m.content} color={fg} linkColor={own ? fg : c.accent} />
              </View>
            ) : a?.type === 'link' && a.url ? (
              <LinkedText text={a.url} color={fg} linkColor={own ? fg : c.accent} />
            ) : null}
          </>
        )}
        <View style={isMedia ? { paddingHorizontal: 8, paddingBottom: 4 } : undefined}>{meta}</View>
      </Pressable>

      {m.reactions?.length ? (
        <View style={[styles.reactions, own ? { justifyContent: 'flex-end' } : null]}>
          {m.reactions.map((r) => (
            <Pressable
              key={r.emoji}
              onPress={() => p.onReact(m, r.emoji)}
              style={[styles.chip, { backgroundColor: r.includes_me ? c.accentFill : c.surface2, borderColor: c.border }]}
            >
              <Text style={{ fontSize: 14 }}>{r.emoji}</Text>
              <Text style={{ color: r.includes_me ? '#fff' : c.text, fontSize: 12, fontWeight: '600' }}>{r.count}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
});

export function DaySeparator({ label }: { label: string }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', marginVertical: 10 }}>
      <Text style={{ color: c.textMuted, fontSize: 12, backgroundColor: c.surface, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 12, paddingVertical: 2, borderRadius: 8 },
  left: { alignItems: 'flex-start' },
  right: { alignItems: 'flex-end' },
  bubble: { maxWidth: '82%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  inBorder: { borderWidth: StyleSheet.hairlineWidth },
  sender: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  reply: { borderLeftWidth: 3, paddingLeft: 8, marginBottom: 6, maxWidth: 260 },
  media: { width: 240, height: 240, borderRadius: 14 },
  video: { backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  videoName: { position: 'absolute', bottom: 8, left: 10, right: 10, color: '#fff', fontSize: 12 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 200, maxWidth: 260 },
  fileIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  metaText: { fontSize: 11 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4, maxWidth: '82%' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
});
