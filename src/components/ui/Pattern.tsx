import { useId, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { colors, radii } from '@/theme/tokens';

const TILE = 28;
const STRIPES = 40; // covers any phone, and a tablet's width
const SPAN = TILE * STRIPES;
const at = Array.from({ length: STRIPES }, (_, i) => i * TILE);
const DOWN = at.map((x) => `M${x} 0h14v${SPAN}h-14z`).join('');
const ACROSS = at.map((y) => `M0 ${y}h${SPAN}v14h-${SPAN}z`).join('');

/**
 * The tablecloth check behind a warm panel. Put it first in a container that clips. `from` is how far down the cloth
 * this piece starts, so two pieces can meet without a seam.
 */
export function Gingham({ from = 0 }: { from?: number }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.cloth]} pointerEvents="none">
      <Svg width={SPAN} height={SPAN} style={{ marginTop: -(from % TILE) }}>
        <Path d={DOWN} fill={colors.orange} fillOpacity={11 / 255} />
        <Path d={ACROSS} fill={colors.orange} fillOpacity={11 / 255} />
      </Svg>
    </View>
  );
}

/** The welcome page's table: the top of a round mat that is wider than the screen. */
export function ClothArch({ width, radius }: { width: number; radius: number }) {
  const edge = radius - Math.sqrt(Math.max(0, radius ** 2 - (width / 2) ** 2));
  const id = `arch${useId().replace(/\W/g, '')}`;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={width} height={SPAN}>
        <Defs>
          <ClipPath id={id}>
            <Path d={`M0 ${edge}A${radius} ${radius} 0 0 1 ${width} ${edge}V${SPAN}H0z`} />
          </ClipPath>
        </Defs>
        <G clipPath={`url(#${id})`}>
          <Rect width={width} height={SPAN} fill={colors.cream2} />
          <Path d={DOWN} fill={colors.orange} fillOpacity={11 / 255} />
          <Path d={ACROSS} fill={colors.orange} fillOpacity={11 / 255} />
        </G>
      </Svg>
    </View>
  );
}

/** A warm panel on gingham. */
export function ClothPanel({ style, children, ...rest }: ViewProps) {
  return (
    <View {...rest} style={[styles.clothPanel, style]}>
      <Gingham />
      {children}
    </View>
  );
}

/** The dark burgundy feature panel, with fine rings spreading from its right edge. */
export function DeepPanel({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const id = `rings${useId().replace(/\W/g, '')}`;
  const { w, h } = size;
  const radii13 = Array.from({ length: Math.ceil(w / 13) }, (_, i) => (i + 1) * 13);
  return (
    <View
      style={[styles.deep, style]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width !== w || height !== h) setSize({ w: width, h: height });
      }}>
      {w > 0 && (
        <Svg width={w} height={h} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1={w * 0.23} y1="0" x2={w} y2="0">
              <Stop offset="0" stopColor={colors.burgundy} stopOpacity={1} />
              <Stop offset="1" stopColor={colors.burgundy} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {radii13.map((r) => (
            <Circle key={r} cx={w} cy={h * 0.4} r={r} fill="none" stroke={colors.orangeSoft} strokeOpacity={0.15} strokeWidth={1} />
          ))}
          <Rect width={w} height={h} fill={`url(#${id})`} />
        </Svg>
      )}
      {children}
    </View>
  );
}

/** A dashed rule across its container. (A dashed border on one side only isn't drawn on every phone.) */
export function Dashes({ color = colors.orange, style }: { color?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ height: 1, overflow: 'hidden' }, style]} pointerEvents="none">
      <Svg width="100%" height={1}>
        <Line x1="0" y1="0.5" x2="1000" y2="0.5" stroke={color} strokeWidth={1} strokeDasharray="4 3" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  cloth: { overflow: 'hidden', backgroundColor: colors.cream2 },
  clothPanel: { overflow: 'hidden', borderRadius: radii.xl, backgroundColor: colors.cream2 },
  deep: { overflow: 'hidden', borderRadius: radii.panel, backgroundColor: colors.burgundy, paddingVertical: 23, paddingHorizontal: 20 },
});
