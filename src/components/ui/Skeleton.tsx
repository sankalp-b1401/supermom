import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, type DimensionValue, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { colors, radii } from '@/theme/tokens';

const BAND = 160;

/** Placeholder for loading content, with a soft light passing over it. Hidden from screen readers. */
export function Skeleton({
  width = '100%',
  height = 14,
  radius = radii.sm,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: ViewStyle;
}) {
  const still = useReducedMotion();
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: 1600, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }),
    );
    loop.start();
    return () => loop.stop();
  }, [t, still]);
  const translateX = t.interpolate({ inputRange: [0, 1], outputRange: [-BAND, 420] });
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: radius, backgroundColor: colors.skeleton, overflow: 'hidden' }, style]}>
      {!still && (
        <Animated.View style={[StyleSheet.absoluteFill, { width: BAND, transform: [{ translateX }] }]}>
          <Svg width={BAND} height="100%">
            <Defs>
              <LinearGradient id="sweep" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={colors.cream2} stopOpacity={0} />
                <Stop offset="0.5" stopColor={colors.cream2} stopOpacity={0.8} />
                <Stop offset="1" stopColor={colors.cream2} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#sweep)" />
          </Svg>
        </Animated.View>
      )}
    </View>
  );
}
