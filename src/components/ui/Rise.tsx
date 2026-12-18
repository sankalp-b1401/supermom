import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** Comes in by rising a little while it fades in. Still when the phone asks for less motion. */
export function Rise({
  from = 8,
  ms = 240,
  style,
  children,
}: {
  from?: number;
  ms?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const still = useReducedMotion();
  const [t] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    Animated.timing(t, {
      toValue: 1,
      duration: still ? 0 : ms,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [t, ms, still]);
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [from, 0] });
  return <Animated.View style={[style, { opacity: t, transform: [{ translateY }] }]}>{children}</Animated.View>;
}
