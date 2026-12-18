import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { DeepPanel, Meter, Text } from '@/components/ui';
import { num, type GoalWithProgress } from '@/lib/goals';
import type { Nutrients } from '@/lib/meals';
import { colors, ICON_STROKE } from '@/theme/tokens';

/** Used until the user sets their own goal. Carbs and fat follow the calorie target (55 % and 25 % of energy). */
const DEFAULT = { calories: 1900, proteinG: 60, fiberG: 30 };

/** A day's calories and four nutrients against their targets, which come from the user's daily goals. */
function totals(nutrients: Nutrients | undefined, goals: GoalWithProgress[]) {
  const daily = (key: 'calories' | 'proteinG' | 'carbsG' | 'fatG' | 'fiberG') => {
    const g = goals.find(({ goal }) => goal.nutrientKey === key && goal.period === 'DAILY')?.goal;
    return g && (g.targetMax || g.target);
  };
  const n = nutrients ?? {};
  const kcal = daily('calories') ?? DEFAULT.calories;
  const fruit = goals.find(({ goal }) => goal.templateId === 'fruit' && goal.period === 'DAILY');
  return {
    calories: n.calories ?? 0,
    target: kcal,
    parts: [
      { label: 'Protein', value: n.proteinG ?? 0, target: daily('proteinG') ?? DEFAULT.proteinG, unit: ' g' },
      { label: 'Carbs', value: n.carbsG ?? 0, target: daily('carbsG') ?? (kcal * 0.55) / 4, unit: ' g' },
      { label: 'Fat', value: n.fatG ?? 0, target: daily('fatG') ?? (kcal * 0.25) / 9, unit: ' g' },
      fruit
        ? { label: 'Fruit', value: fruit.progress.current, target: fruit.goal.target, unit: '' }
        : { label: 'Fibre', value: n.fiberG ?? 0, target: daily('fiberG') ?? DEFAULT.fiberG, unit: ' g' },
    ],
  };
}
type Props = { nutrients: Nutrients | undefined; goals: GoalWithProgress[] };
const whole = (n: number) => num(Math.round(n));

/** Home's line about today, opening Meals. */
export function MealsStrip({ nutrients, goals }: Props) {
  const t = totals(nutrients, goals);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Today's meals, ${whole(t.calories)} of ${whole(t.target)} kilocalories`}
      onPress={() => router.navigate('/log')}
      style={({ pressed }) => [styles.strip, pressed && { opacity: 0.65 }]}>
      <View style={{ flex: 1, gap: 10 }}>
        <View style={styles.between}>
          <Text variant="bodyStrong">Today’s meals</Text>
          <Text variant="small" color="muted">
            {whole(t.calories)} / {whole(t.target)} kcal
          </Text>
        </View>
        <Meter progress={t.calories / t.target} />
      </View>
      <ChevronRight size={19} strokeWidth={ICON_STROKE} color={colors.maroon} />
    </Pressable>
  );
}

/** The burgundy panel with a day's energy and nutrients. */
export function EnergyPanel({ title, nutrients, goals }: Props & { title: string }) {
  const t = totals(nutrients, goals);
  return (
    <DeepPanel>
      <Text variant="eyebrow" color="orangeSoft">
        {title}
      </Text>
      <View style={styles.energy}>
        <Text variant="display" color="white" style={{ fontSize: 46, lineHeight: 48 }}>
          {whole(t.calories)}
        </Text>
        <Text color="orangeSoft">/ {whole(t.target)} kcal</Text>
      </View>
      <View style={styles.parts}>
        {t.parts.map((p) => (
          <View key={p.label} style={{ flex: 1, gap: 4 }}>
            <Text variant="caption" color="orangeSoft" numberOfLines={1}>
              {p.label}
            </Text>
            <Text variant="caption" color="white" numberOfLines={1} adjustsFontSizeToFit style={{ fontWeight: '700' }}>
              {whole(p.value)}/{whole(p.target)}
              {p.unit}
            </Text>
            <Meter dark height={5} progress={p.value / p.target} label={p.label} />
          </View>
        ))}
      </View>
    </DeepPanel>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  energy: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginTop: 8, marginBottom: 14 },
  parts: { flexDirection: 'row', gap: 10 },
});
