import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { BookOpen, House, Target, UtensilsCrossed, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { Mascot } from '@/components/Mascot';
import { Text } from '@/components/ui';
import { colors } from '@/theme/tokens';

/** Thin, rounded line icons (Lucide), all the same size and stroke. */
export const TAB_ICONS: Record<string, LucideIcon> = {
  index: House,
  recipes: BookOpen,
  log: UtensilsCrossed,
  goals: Target,
};
export const ICON_SIZE = 24;
export const ICON_STROKE = 1.75;

const BAR = 64; // height of the bar body (flat top edge to bottom), above the system inset
const BTN = 56; // centre button diameter
const RING = 4; // white ring around the button
const OUTER = BTN + RING * 2; // button plus ring
const GAP = 5; // uniform gap between the ring and the notch
const NOTCH = OUTER / 2 + GAP; // notch radius, centred on the bar's top edge
const SHOULDER = 10; // radius of the rounded shoulders joining the flat edge to the notch
const RISE = NOTCH + 2; // how far the drawing reaches above the top edge (the gap fill, plus a little room)

/** Space a tab screen must leave at its bottom: the bar body and the safe-area inset (not the button's rise). */
export function useTabBarInset() {
  return BAR + useSafeAreaInsets().bottom;
}

/**
 * The bar's outline: a flat top edge with a concave semicircular notch (cradle) at the centre, joined to the
 * flat edge by rounded shoulders. Each shoulder is a circle tangent to the edge and to the notch.
 * `top` is the y of the flat edge inside the drawing.
 */
function barPath(w: number, h: number, top: number) {
  const c = w / 2;
  const dx = Math.sqrt((NOTCH + SHOULDER) ** 2 - SHOULDER ** 2); // shoulder centre's offset from c
  const k = NOTCH / (NOTCH + SHOULDER);
  const nx = dx * k; // where each shoulder meets the notch
  const ny = top + SHOULDER * k;
  return [
    `M0 ${top}`,
    `L${c - dx} ${top}`,
    `A${SHOULDER} ${SHOULDER} 0 0 1 ${c - nx} ${ny}`,
    `A${NOTCH} ${NOTCH} 0 0 0 ${c + nx} ${ny}`,
    `A${SHOULDER} ${SHOULDER} 0 0 1 ${c + dx} ${top}`,
    `L${w} ${top}`,
    `L${w} ${h}`,
    `L0 ${h}`,
    'Z',
  ].join(' ');
}

export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const body = BAR + insets.bottom;
  const height = RISE + body; // drawing height: the body plus the area the button rises into
  const askRoute = state.routes.find((r) => r.name === 'ask');
  const pressTab = (key: string) => {
    const focused = state.routes[state.index]?.key === key;
    const event = emitter.emit({ type: 'tabPress', target: key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigateToTab(key);
  };

  // The root is absolutely positioned over the bottom of the screen, so it reserves no layout space: tab
  // screens run the full height and are hidden only by what is drawn (the bar's silhouette and the button).
  // Its box also covers the transparent area the button rises into, so the button stays tappable on Android
  // (which ignores touches outside a view's bounds); that area passes touches through to the page.
  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.wrap, { height }]}
      pointerEvents="box-none">
      {width > 0 && (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
          {/* Solid page-colour disc filling the gap between the ring and the notch, so page content never
              shows through it. Drawn before the bar (so the bar covers its lower half) and under the button. */}
          <Circle cx={width / 2} cy={RISE} r={NOTCH} fill={colors.background} />
          {/* one faint hairline along the top edge and the notch */}
          <Path d={barPath(width, height, RISE)} fill={colors.white} stroke="rgba(42,26,30,0.07)" strokeWidth={1} />
        </Svg>
      )}
      <View style={[styles.row, { paddingBottom: insets.bottom, top: RISE, height: body }]}>
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;
          const label = typeof options.title === 'string' ? options.title : route.name;
          const onPress = () => pressTab(route.key);
          const onLongPress = () => emitter.emit({ type: 'tabLongPress', target: route.key });
          const tint = focused ? colors.maroon : colors.muted;

          if (route.name === 'ask') {
            // The round button itself is drawn over the ring after this row; this slot holds its label.
            return (
              <Pressable
                key={route.key}
                accessibilityRole="button"
                accessibilityState={{ selected: focused }}
                accessibilityLabel="Ask Supermom"
                onPress={onPress}
                onLongPress={onLongPress}
                style={styles.slot}>
                <View style={styles.iconBox} />
                <Text style={[styles.label, { color: tint }, focused && styles.labelOn]}>Ask</Text>
              </Pressable>
            );
          }

          const Icon = TAB_ICONS[route.name] ?? House;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              onPress={onPress}
              onLongPress={onLongPress}
              style={styles.slot}>
              <View style={styles.iconBox}>
                <Icon size={ICON_SIZE} strokeWidth={focused ? 2 : ICON_STROKE} color={tint} />
              </View>
              <Text style={[styles.label, { color: tint }, focused && styles.labelOn]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {width > 0 && askRoute && (
        <View pointerEvents="box-none" style={[styles.askRing, { left: width / 2 - OUTER / 2 }]}>
          <Pressable
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onPress={() => pressTab(askRoute.key)}
            style={({ pressed }) => [styles.askBtn, pressed && { transform: [{ scale: 0.96 }] }]}>
            <Mascot size={38} pose="waving" />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'transparent' },
  row: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'flex-start', paddingTop: 8 },
  slot: { flex: 1, alignItems: 'center', gap: 4 },
  iconBox: { height: 30, justifyContent: 'center' },
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 0.1 },
  labelOn: { fontWeight: '700' },
  // white ring: an outer circle wrapping the button, centred on the bar's top edge
  askRing: {
    position: 'absolute',
    top: RISE - OUTER / 2,
    width: OUTER,
    height: OUTER,
    borderRadius: OUTER / 2,
    padding: RING,
    backgroundColor: colors.white,
    ...Platform.select({
      android: { elevation: 2 },
      default: {
        shadowColor: '#2A1A1E',
        shadowOpacity: 0.08,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 1 },
      },
    }),
  },
  askBtn: {
    flex: 1,
    borderRadius: BTN / 2,
    backgroundColor: colors.cream, // maroon would hide the apron's maroon ties
    alignItems: 'center',
    justifyContent: 'center',
  },
});
