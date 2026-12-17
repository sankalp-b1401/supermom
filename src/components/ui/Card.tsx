import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { colors, radii, shadow, spacing } from '@/theme/tokens';

export type CardProps = ViewProps & {
  tone?: 'white' | 'cream';
  onPress?: () => void;
  padded?: boolean;
  /** No drop shadow (Home uses flat cards). */
  flat?: boolean;
};

export function Card({ tone = 'white', onPress, padded = true, flat, style, children, ...rest }: CardProps) {
  const base = [
    styles.card,
    !flat && styles.raised,
    tone === 'cream' ? styles.cream : styles.white,
    padded && styles.padded,
    style,
  ];
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>
        {children}
      </Pressable>
    );
  }
  return (
    <View {...rest} style={base}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, borderWidth: 1 },
  raised: { ...shadow.card },
  white: { backgroundColor: colors.white, borderColor: colors.line },
  cream: { backgroundColor: colors.cream, borderColor: '#F1D5BF' },
  padded: { padding: spacing.lg },
});
