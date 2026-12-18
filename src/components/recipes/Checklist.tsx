import { Check } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { scaledIngredient, type IngredientLine } from '@/lib/recipes';
import { colors } from '@/theme/tokens';

/** A recipe's ingredients, in their groups, to tick off while cooking. `ticked` holds their places in the list. */
export function Checklist({
  lines,
  factor,
  ticked,
  onTick,
}: {
  lines: (IngredientLine | null)[];
  factor: number;
  ticked: number[];
  onTick: (i: number) => void;
}) {
  return (
    <View>
      {lines.map((l, i) => {
        if (!l) return null;
        const on = ticked.includes(i);
        const group = l.group && l.group !== lines[i - 1]?.group ? l.group : null;
        return (
          <View key={i}>
            {group && (
              <Text variant="eyebrow" style={styles.group}>
                {group}
              </Text>
            )}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => onTick(i)}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
              <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={15} strokeWidth={2.5} color={colors.white} />}</View>
              <Text style={[{ flex: 1 }, on && styles.done]}>
                {scaledIngredient(l, factor)}
                {l.optional ? <Text color="muted"> (optional)</Text> : null}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { paddingTop: 18, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#A98D83',
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: colors.maroon, borderColor: colors.maroon },
  done: { textDecorationLine: 'line-through', color: colors.muted },
});
