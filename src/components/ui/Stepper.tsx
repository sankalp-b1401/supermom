import { Minus, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radii } from '@/theme/tokens';

import { Text } from './Text';

/** − value +, for amounts. `label` names what is being changed for screen readers. */
export function Stepper({
  value,
  label,
  onMinus,
  onPlus,
  minusDisabled,
}: {
  value: string;
  label: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled?: boolean;
}) {
  return (
    <View style={styles.wrap} accessibilityLabel={`${label}: ${value}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Less ${label}`}
        hitSlop={8}
        disabled={minusDisabled}
        onPress={onMinus}
        style={({ pressed }) => [styles.btn, pressed && { backgroundColor: colors.cream2 }]}>
        <Minus size={16} strokeWidth={2} color={minusDisabled ? colors.line : colors.maroon} />
      </Pressable>
      <Text variant="small" align="center" style={styles.value} numberOfLines={1}>
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More ${label}`}
        hitSlop={8}
        onPress={onPlus}
        style={({ pressed }) => [styles.btn, pressed && { backgroundColor: colors.cream2 }]}>
        <Plus size={16} strokeWidth={2} color={colors.maroon} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  btn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  value: { minWidth: 30, fontWeight: '700' },
});
