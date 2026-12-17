import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { colors, type ColorName } from '@/theme/tokens';

import { Text } from './Text';

/** Circular progress (Today rings, goal progress). `progress` is 0..1; values over 1 show a full ring. */
export function ProgressRing({
  progress,
  size = 72,
  stroke = 8,
  color = 'orange',
  label,
  sublabel,
}: {
  progress: number;
  size?: number;
  stroke?: number;
  color?: ColorName;
  label?: string;
  sublabel?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, progress || 0));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }}
      style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.line} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors[color]}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - p)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        {label && (
          <Text variant="caption" color="maroonInk" style={{ fontWeight: '800' }}>
            {label}
          </Text>
        )}
        {sublabel && (
          <Text variant="caption" color="muted" style={{ fontSize: 10 }}>
            {sublabel}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ center: { alignItems: 'center', justifyContent: 'center' } });
