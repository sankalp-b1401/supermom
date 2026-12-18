import { Check, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { colors, ICON_STROKE, radii } from '@/theme/tokens';

import { Text } from './Text';

export function Chip({
  label,
  selected,
  onPress,
  icon: Icon,
  multi,
  small,
  grow,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  /** One of several that can be on together: a tick marks each selected one. */
  multi?: boolean;
  /** The compact size of the quick filters. */
  small?: boolean;
  /** Shares the row's width. */
  grow?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const fg = selected ? colors.white : colors.ink;
  return (
    <Pressable
      accessibilityRole={onPress ? (multi ? 'checkbox' : 'button') : 'text'}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={multi ? { checked: !!selected, disabled } : { selected: !!selected, disabled }}
      disabled={disabled || !onPress}
      hitSlop={small ? { top: 7, bottom: 7 } : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        small && styles.small,
        grow && { flexGrow: 1 },
        selected ? styles.on : styles.off,
        small && !selected && { borderColor: colors.border }, // the same line as the search bar it sits under
        (pressed || disabled) && { opacity: disabled ? 0.45 : 0.8 },
      ]}>
      {multi && selected && <Check size={14} strokeWidth={2.5} color={fg} />}
      {Icon && <Icon size={small ? 14 : 15} strokeWidth={ICON_STROKE} color={fg} />}
      <Text variant="small" color={selected ? 'white' : 'ink'} style={[styles.label, small && styles.smallLabel]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Chips that wrap. */
export function Chips({ style, ...rest }: ViewProps) {
  return <View {...rest} style={[styles.wrap, style]} />;
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 42,
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  small: { minHeight: 32, paddingHorizontal: 8, paddingVertical: 4, gap: 5 },
  label: { fontWeight: '600', flexShrink: 1 },
  smallLabel: { fontSize: 12, lineHeight: 17 },
  on: { backgroundColor: colors.burgundy, borderColor: colors.burgundy },
  off: { backgroundColor: colors.white, borderColor: colors.line },
});
