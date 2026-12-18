import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/ui';
import { colors } from '@/theme/tokens';

const native = Platform.OS !== 'web';
const INK = colors.maroon;
const LINE_MS = 2200;
/** While Supermom hasn't said what she is doing. */
const LINES = ['Thinking…', 'Stirring up ideas…', 'Tasting for salt…'];

function loop(value: Animated.Value, duration: number, delay = 0) {
  const to = (toValue: number) => Animated.timing(value, { toValue, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: native });
  return Animated.loop(Animated.sequence([Animated.delay(delay), to(1), to(0)]));
}

/**
 * An icon-sized loader in one dark colour, drawn like a line icon (24-unit grid, 2-unit strokes): a pot with a
 * spoon stirring in it and two wisps of steam.
 */
function StirringPot({ size = 30 }: { size?: number }) {
  const still = useReducedMotion();
  const stir = useState(() => new Animated.Value(0))[0];
  const steamA = useState(() => new Animated.Value(0))[0];
  const steamB = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    if (still) return;
    const anims = [loop(stir, 600), loop(steamA, 900), loop(steamB, 900, 450)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [still, stir, steamA, steamB]);

  const u = size / 24; // one grid unit in pixels
  const steam = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0.15, 1, 0.15] }),
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [u, -u] }) }],
  });
  const stroke = { stroke: INK, strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };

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
          { transform: [{ rotate: stir.interpolate({ inputRange: [0, 1], outputRange: still ? ['0deg', '0deg'] : ['-24deg', '24deg'] }) }] },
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

/** Supermom is answering: the pot being stirred, and what she's doing ("Checking your recipe book…"), or lines that take turns. */
export function Thinking({ text }: { text?: string | null }) {
  const [i, setI] = useState(0);
  const [fade] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (text) return;
    const t = setInterval(() => {
      Animated.timing(fade, { toValue: 0, duration: 160, useNativeDriver: native }).start(() => {
        setI((n) => n + 1);
        Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: native }).start();
      });
    }, LINE_MS);
    return () => {
      clearInterval(t);
      fade.stopAnimation();
      fade.setValue(1);
    };
  }, [text, fade]);
  return (
    <View style={styles.row} accessibilityLiveRegion="polite" accessible accessibilityLabel={text ?? 'Supermom is thinking'}>
      <StirringPot />
      <Animated.View style={{ flexShrink: 1, opacity: fade }}>
        <Text color="maroon">{text ?? LINES[i % LINES.length]}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'flex-start' },
});
