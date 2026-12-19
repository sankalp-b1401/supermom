import { Image } from 'expo-image';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { BookOpen, House, Target, Utensils, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/ui';
import { colors, ICON_STROKE } from '@/theme/tokens';

export { ICON_STROKE };

const TAB_ICONS: Record<string, LucideIcon> = {
  index: House,
  recipes: BookOpen,
  log: Utensils,
  goals: Target,
};
const pocket = require('@/assets/images/pocket.png');
const BAR = 60; // height above the system inset, beside the pocket
const RISE = 6; // how far the pocket stands above the bar
const POCKET = { width: 66, height: 58.3, pad: 7.2 }; // `pad`: room for its shadow around the picture
const FADE = 16; // height of its shadow

/** The bar's top edge: flat, then a short sweep up into each side of the pocket. Behind the pocket it doesn't show. */
function edge(width: number, height: number) {
  const l = width / 2 - POCKET.width / 2 + 2;
  const r = width - l;
  return [
    `M0 ${RISE} H${l - 15}`,
    `C${l - 9} ${RISE} ${l - 4} ${RISE - 1.5} ${l} ${RISE - 4}`,
    `L${l + 6} ${RISE + 4} H${r - 6} L${r} ${RISE - 4}`,
    `C${r + 4} ${RISE - 1.5} ${r + 9} ${RISE} ${r + 15} ${RISE}`,
    `H${width} V${height} H0 Z`,
  ].join(' ');
}

/** Space a tab screen must leave at its bottom. */
export function useTabBarInset() {
  return BAR + 4 + useSafeAreaInsets().bottom;
}

/** The white bar with Supermom's apron pocket in the middle: tap it to ask her. Two tabs on each side. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const height = RISE + BAR + insets.bottom;
  const shape = edge(width, height);
  return (
    <View pointerEvents="box-none" style={[styles.bar, { height, paddingLeft: 6 + insets.left, paddingRight: 6 + insets.right }]}>
      {/* so a tap between two tabs doesn't reach the page behind */}
      <View style={styles.block} />
      <Svg pointerEvents="none" width={width} height={height + FADE} viewBox={`0 ${-FADE} ${width} ${height + FADE}`} style={styles.shape}>
        {/* a faint shadow on the page above */}
        <Defs>
          <LinearGradient id="navShade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.taupe} stopOpacity={0} />
            <Stop offset="0.55" stopColor={colors.taupe} stopOpacity={0.015} />
            <Stop offset="1" stopColor={colors.taupe} stopOpacity={0.06} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={RISE - FADE} width={width} height={FADE} fill="url(#navShade)" />
        <Path d={shape} fill={colors.white} />
      </Svg>
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const focused = state.index === index;
        const label = typeof options.title === 'string' ? options.title : route.name;
        const ask = route.name === 'ask';
        const Icon = TAB_ICONS[route.name] ?? House;
        const tint = focused ? colors.maroon : colors.taupe;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={ask ? 'Ask Supermom' : label}
            onPress={() => {
              const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            }}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [
              ask ? styles.ask : styles.slot,
              pressed && (ask ? { transform: [{ scale: 0.95 }] } : { opacity: 0.75 }),
            ]}>
            {ask ? (
              <Image source={pocket} style={styles.pocket} contentFit="fill" />
            ) : (
              <>
                <Icon size={22} strokeWidth={2} color={tint} />
                <Text variant="eyebrow" numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.label, { color: tint }]}>
                  {label}
                </Text>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: RISE,
    overflow: 'visible',
  },
  block: { position: 'absolute', left: 0, right: 0, top: RISE, bottom: 0 },
  shape: { position: 'absolute', left: 0, top: -FADE },
  slot: { flex: 1, height: BAR, alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: 1 },
  ask: { flex: 1, height: POCKET.height, marginTop: -RISE },
  pocket: {
    position: 'absolute',
    left: '50%',
    marginLeft: -POCKET.width / 2 - POCKET.pad,
    top: -POCKET.pad,
    width: POCKET.width + 2 * POCKET.pad,
    height: POCKET.height + 2 * POCKET.pad,
  },
  label: { fontSize: 11, lineHeight: 14, letterSpacing: 0, textTransform: 'none', fontWeight: '800' },
});
