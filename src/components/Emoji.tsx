import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type TextProps } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { emojiKey, fontText, inFont, splitEmoji } from '@/lib/emoji';
import { EMOJI_ANIMATED } from '@/lib/emojiData';
import { emojiStyle } from '@/lib/emojiFont';
import { tick } from '@/lib/haptics';
import { useLowMotion } from '@/lib/motion';
import { isFreshReaction } from '@/lib/reactions';
import { motion } from '@/lib/theme';

/** Эмодзи в квадрате size × size — одинаковые на всех телефонах; animated — если есть анимация. */
export function Emoji({ e, size, animated }: { e: string; size: number; animated?: boolean }) {
  const moving = animated ? EMOJI_ANIMATED[emojiKey(e)] : undefined;
  return moving ? <Moving source={moving} e={e} size={size} /> : <Glyph e={e} size={size} />;
}

function Glyph({ e, size }: { e: string; size: number }) {
  const font = inFont(e) ? emojiStyle() : undefined;
  return (
    // 0,857 = 96 / 112: ширина знака в шрифте — 1,167 кегля; у системных эмодзи близко к тому же
    <Text allowFontScaling={false} accessibilityLabel={e} style={[{ fontSize: size * 0.857, includeFontPadding: false, color: '#000' }, font]}>
      {font ? fontText(e) : e}
    </Text>
  );
}

function Moving({ source, e, size }: { source: number; e: string; size: number }) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ width: size, height: size }}>
      {/* пока анимация открывается, на её месте — неподвижный */}
      {shown ? null : <Glyph e={e} size={size} />}
      <Image source={source} onDisplay={() => setShown(true)} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory" accessibilityLabel={e} />
    </View>
  );
}

/** Эмодзи внутри текста нашим шрифтом. Для кусков внутри <Text>. */
export function EmojiInline({ text }: { text: string }) {
  const parts = emojiStyle() && splitEmoji(text);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.emoji && inFont(p.text) ? (
          <Text key={i} style={emojiStyle()}>
            {fontText(p.text)}
          </Text>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/** Строка текста с эмодзи: предпросмотр чата, цитата, закреп. */
export function EmojiText({ text, ...rest }: Omit<TextProps, 'children'> & { text: string }) {
  return (
    <Text {...rest}>
      <EmojiInline text={text} />
    </Text>
  );
}

const PLAY_MS = 6000;

/** Сообщение из одних эмодзи: крупно, проигрывается при появлении и ещё раз — по нажатию. */
export function BigEmoji({ list, size, onLongPress, ...hold }: { list: string[]; size: number; onLongPress: () => void; onPressIn: () => void; onPressOut: () => void }) {
  const low = useLowMotion();
  const [play, setPlay] = useState(1);
  const s = useSharedValue(1);
  useEffect(() => {
    if (!play) return;
    const t = setTimeout(() => setPlay(0), PLAY_MS); // не крутим вечно: лента и батарея
    return () => clearTimeout(t);
  }, [play]);
  const bounce = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return (
    <Pressable
      {...hold}
      onLongPress={onLongPress}
      delayLongPress={250}
      onPress={() => {
        tick();
        setPlay((n) => n + 1);
        if (!low) s.set(withSequence(withTiming(1.16, { duration: 110 }), withSpring(1, motion.release)));
      }}
      accessibilityLabel={list.join(' ')}
    >
      <Animated.View style={[{ flexDirection: 'row', gap: 4 }, bounce]}>
        {list.map((e, i) => (
          <Emoji key={i} e={e} size={size} animated={play > 0 && !low} />
        ))}
      </Animated.View>
    </Pressable>
  );
}

/** Эмодзи в плашке реакции: только что поставленная проигрывается, остальные стоят. */
export function ReactionEmoji({ messageId, e, size }: { messageId: number; e: string; size: number }) {
  const low = useLowMotion();
  const [live, setLive] = useState(() => isFreshReaction(messageId, e));
  useEffect(() => {
    if (!live) return;
    const t = setTimeout(() => setLive(false), 3000);
    return () => clearTimeout(t);
  }, [live]);
  return (
    <View style={{ width: size, height: size }}>
      <Emoji e={e} size={size} animated={live && !low} />
    </View>
  );
}
