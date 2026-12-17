import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

import { CHAT } from './Bubble';

function loop(value: Animated.Value, duration: number, delay = 0) {
  return Animated.loop(
    Animated.sequence([
      Animated.delay(delay),
      Animated.timing(value, { toValue: 1, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(value, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]),
  );
}

const INK = colors.maroonInk;

/**
 * An icon-sized loader in one dark colour, drawn like a line icon (24-unit grid, 2-unit strokes): a pot with a
 * spoon stirring in it and two wisps of steam.
 */
export function StirringPot({ size = 18 }: { size?: number }) {
  const stir = useState(() => new Animated.Value(0))[0];
  const steamA = useState(() => new Animated.Value(0))[0];
  const steamB = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    const anims = [loop(stir, 600), loop(steamA, 900), loop(steamB, 900, 450)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [stir, steamA, steamB]);

  const u = size / 24; // one grid unit in pixels
  const steam = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0.15, 1, 0.15] }),
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [u, -u] }) }],
  });
  const stroke = { stroke: INK, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };

  return (
    <View style={{ width: size, height: size }}>
      {/* Steam wisps either side of the spoon. */}
      <Animated.View style={[styles.abs, { left: 4 * u, top: 1 * u }, steam(steamA)]}>
        <Svg width={4 * u} height={7 * u} viewBox="0 0 4 7">
          <Path d="M2 6C1 5 3 4 2 3C1 2 3 1.5 2 1" {...stroke} strokeWidth={1.6} />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.abs, { left: 16 * u, top: 1 * u }, steam(steamB)]}>
        <Svg width={4 * u} height={7 * u} viewBox="0 0 4 7">
          <Path d="M2 6C1 5 3 4 2 3C1 2 3 1.5 2 1" {...stroke} strokeWidth={1.6} />
        </Svg>
      </Animated.View>
      {/* Spoon: the view is twice the handle's length and centred on the pivot at the rim, so it rocks from there. */}
      <Animated.View
        style={[
          styles.abs,
          { left: 10 * u, top: 1 * u, width: 4 * u, height: 20 * u },
          { transform: [{ rotate: stir.interpolate({ inputRange: [0, 1], outputRange: ['-24deg', '24deg'] }) }] },
        ]}>
        <Svg width={4 * u} height={20 * u} viewBox="0 0 4 20">
          <Path d="M2 1V10" {...stroke} />
        </Svg>
      </Animated.View>
      <Svg width={size} height={size} viewBox="0 0 24 24" style={styles.abs}>
        <Path d="M4 11H20V16A4 4 0 0 1 16 20H8A4 4 0 0 1 4 16Z" {...stroke} />
        <Path d="M2 12H4M20 12H22" {...stroke} />
      </Svg>
    </View>
  );
}

/** The loader with lines that change every couple of seconds, under the agent's "got it" message. */
export function WorkingRow({ lines }: { lines: string[] }) {
  const [i, setI] = useState(0);
  const fade = useState(() => new Animated.Value(1))[0];
  const key = lines.join('|');

  useEffect(() => {
    const t = setInterval(() => {
      Animated.timing(fade, { toValue: 0, duration: 160, useNativeDriver: true }).start(() => {
        setI((n) => n + 1);
        Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }).start();
      });
    }, 2200);
    return () => clearInterval(t);
  }, [key, fade]);

  return (
    <View style={styles.working} accessibilityLiveRegion="polite">
      <StirringPot />
      <Animated.View style={{ flexShrink: 1, opacity: fade }}>
        <Text variant="small" style={{ color: INK }}>
          {lines[i % lines.length]}
        </Text>
      </Animated.View>
    </View>
  );
}

/** WhatsApp's "typing…" bubble: three dots that bob in turn. */
export function TypingBubble() {
  const dots = [useState(() => new Animated.Value(0))[0], useState(() => new Animated.Value(0))[0], useState(() => new Animated.Value(0))[0]];
  useEffect(() => {
    const anims = dots.map((d, n) => loop(d, 320, n * 160));
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View style={styles.typing} accessibilityLabel="Supermom is typing">
      {dots.map((d, n) => (
        <Animated.View
          key={n}
          style={[
            styles.dot,
            {
              opacity: d.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
              transform: [{ translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }],
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  working: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    alignSelf: 'flex-start',
    marginLeft: 12,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    maxWidth: '84%',
  },
  typing: {
    flexDirection: 'row',
    gap: 4,
    alignSelf: 'flex-start',
    marginLeft: 8,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
    borderRadius: radii.md,
    borderTopLeftRadius: 0,
    backgroundColor: CHAT.agent,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
});
