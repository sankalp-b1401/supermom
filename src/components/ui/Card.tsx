import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { colors, radii } from '@/theme/tokens';

export type CardProps = ViewProps & {
  tone?: 'white' | 'cream' | 'cream2';
  onPress?: () => void;
  padded?: boolean;
};

/** A flat rounded panel. Lists use separators instead. */
export function Card({ tone = 'white', onPress, padded = true, style, children, ...rest }: CardProps) {
  const base = [styles.card, styles[tone], padded && styles.padded, style];
  if (onPress) {
    return (
      <Pressable {...rest} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>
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
  card: { borderRadius: radii.xl, borderWidth: 1 },
  white: { backgroundColor: colors.white, borderColor: colors.line },
  cream: { backgroundColor: colors.cream, borderColor: colors.cream },
  cream2: { backgroundColor: colors.cream2, borderColor: colors.line },
  padded: { padding: 16 },
});
