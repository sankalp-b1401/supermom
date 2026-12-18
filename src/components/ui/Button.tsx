import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, ICON_STROKE, radii, type ColorName } from '@/theme/tokens';

import { Text } from './Text';

type Variant = 'primary' | 'secondary' | 'light' | 'ghost' | 'danger';

const look: Record<Variant, { bg: string; pressed: string; fg: ColorName; border?: string }> = {
  primary: { bg: colors.maroon, pressed: colors.maroonInk, fg: 'white' },
  secondary: { bg: 'transparent', pressed: colors.cream2, fg: 'maroon', border: colors.outline },
  light: { bg: colors.cream2, pressed: colors.cream, fg: 'burgundy' },
  ghost: { bg: 'transparent', pressed: colors.cream2, fg: 'maroon' },
  danger: { bg: 'transparent', pressed: colors.cream2, fg: 'danger' },
};

export type ButtonProps = {
  title: string;
  onPress?: () => void;
  variant?: Variant;
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  /** The icon goes after the title. */
  iconAfter?: boolean;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  /** Shares a row equally with the buttons beside it. */
  grow?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
};

/** One primary (maroon) pill per screen; the rest are outlined, or plain text (ghost, danger). */
export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  iconAfter,
  loading,
  disabled,
  fullWidth,
  grow,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const l = look[variant];
  const inactive = disabled || loading;
  const mark = loading ? (
    <ActivityIndicator size="small" color={colors[l.fg]} />
  ) : (
    Icon && <Icon size={size === 'sm' ? 17 : 19} strokeWidth={ICON_STROKE} color={colors[l.fg]} />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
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
          alignSelf: fullWidth ? 'stretch' : 'center',
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
        grow && styles.grow,
        style,
      ]}>
      <View style={styles.row}>
        {!iconAfter && mark}
        <Text variant={size === 'sm' ? 'label' : 'bodyStrong'} color={l.fg} align="center" style={styles.title}>
          {title}
        </Text>
        {iconAfter && mark}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radii.pill, borderWidth: 1, justifyContent: 'center' },
  md: { minHeight: 52, paddingHorizontal: 14, paddingVertical: 8 },
  sm: { minHeight: 42, paddingHorizontal: 16, paddingVertical: 6 },
  grow: { flex: 1, alignSelf: 'auto' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { flexShrink: 1 },
});
