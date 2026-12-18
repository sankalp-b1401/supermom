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
  plusDisabled,
  big,
}: {
  value: string;
  label: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled?: boolean;
  plusDisabled?: boolean;
  /** Serif value, for a time. */
  big?: boolean;
}) {
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Less ${label}`}
        accessibilityState={{ disabled: !!minusDisabled }}
        hitSlop={{ top: 3, bottom: 3, left: 6 }}
        disabled={minusDisabled}
        onPress={onMinus}
        style={({ pressed }) => [styles.btn, (pressed || minusDisabled) && styles.dim]}>
        <Minus size={17} strokeWidth={1.75} color={colors.maroon} />
      </Pressable>
      <Text
        variant={big ? 'dish' : 'label'}
        color={big ? 'burgundy' : 'ink'}
        align="center"
        style={styles.value}
        numberOfLines={1}
        accessibilityLabel={`${label}: ${value}`}
        accessibilityLiveRegion="polite">
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More ${label}`}
        accessibilityState={{ disabled: !!plusDisabled }}
        hitSlop={{ top: 3, bottom: 3, right: 6 }}
        disabled={plusDisabled}
        onPress={onPlus}
        style={({ pressed }) => [styles.btn, (pressed || plusDisabled) && styles.dim]}>
        <Plus size={17} strokeWidth={1.75} color={colors.maroon} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  btn: { width: 39, height: 42, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.35 },
  value: { minWidth: 20 },
});
