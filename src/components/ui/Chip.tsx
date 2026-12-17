import { Pressable, StyleSheet } from 'react-native';

import { colors, radii, spacing } from '@/theme/tokens';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export function Chip({
  label,
  selected,
  onPress,
  icon,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: IconName;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.on : styles.off,
        pressed && { opacity: 0.8 },
      ]}>
      {icon && <Icon name={icon} size={14} color={selected ? 'maroonInk' : 'muted'} />}
      <Text variant="small" color={selected ? 'maroonInk' : 'ink'} style={selected && { fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  on: { backgroundColor: colors.orangeSoft, borderColor: colors.orange },
  off: { backgroundColor: colors.cream2, borderColor: colors.line },
});
