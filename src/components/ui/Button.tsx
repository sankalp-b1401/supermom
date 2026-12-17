import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, radii, spacing, type ColorName } from '@/theme/tokens';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Variant = 'primary' | 'secondary' | 'accent' | 'ghost';

const look: Record<Variant, { bg: string; pressed: string; fg: ColorName; border?: string }> = {
  primary: { bg: colors.maroon, pressed: colors.maroonInk, fg: 'white' },
  secondary: { bg: colors.white, pressed: colors.cream2, fg: 'maroon', border: colors.maroon },
  accent: { bg: colors.orange, pressed: '#A9471F', fg: 'white' },
  ghost: { bg: 'transparent', pressed: colors.cream2, fg: 'maroon' },
};

export type ButtonProps = {
  title: string;
  onPress?: () => void;
  variant?: Variant;
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: ViewStyle;
};

/** One primary (maroon) button per screen; others are secondary, accent or ghost. */
export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  disabled,
  fullWidth,
  style,
}: ButtonProps) {
  const l = look[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={() => {
        if (Platform.OS !== 'web') Haptics.selectionAsync();
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        size === 'sm' ? styles.sm : styles.md,
        {
          backgroundColor: pressed ? l.pressed : l.bg,
          borderColor: l.border ?? 'transparent',
          opacity: inactive ? 0.55 : 1,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
        },
        style,
      ]}>
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator size="small" color={colors[l.fg]} />
        ) : (
          icon && <Icon name={icon} size={size === 'sm' ? 16 : 20} color={l.fg} />
        )}
        <Text variant={size === 'sm' ? 'small' : 'bodyStrong'} color={l.fg} style={{ fontWeight: '700' }}>
          {title}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radii.md, borderWidth: 1.5, justifyContent: 'center' },
  md: { minHeight: 48, paddingHorizontal: spacing.xl },
  sm: { minHeight: 34, paddingHorizontal: spacing.md, borderRadius: radii.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
});
