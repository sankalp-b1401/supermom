import { StyleSheet, View } from 'react-native';

import { Card, ProgressRing, Text } from '@/components/ui';
import { num, type GoalWithProgress } from '@/lib/goals';
import type { Nutrients } from '@/lib/meals';
import { spacing, type ColorName } from '@/theme/tokens';

/** Used until the user sets their own goal. Carbs and fat follow the calorie target (55 % and 25 % of energy). */
const DEFAULT = { calories: 1900, proteinG: 60, fiberG: 30 };

/** A day's calories with protein, carbs and fat rings, and fruit (if it's a goal) or fibre. Targets come from daily goals. */
export function RingsCard({
  title,
  nutrients,
  goals,
  onPress,
}: {
  title: string;
  nutrients: Nutrients | undefined;
  goals: GoalWithProgress[];
  onPress?: () => void;
}) {
  const daily = (key: 'calories' | 'proteinG' | 'carbsG' | 'fatG' | 'fiberG') => {
    const g = goals.find(({ goal }) => goal.nutrientKey === key && goal.period === 'DAILY')?.goal;
    return g && (g.targetMax || g.target);
  };
  const n = nutrients ?? {};
  const kcal = daily('calories') ?? DEFAULT.calories;
  const fruit = goals.find(({ goal }) => goal.templateId === 'fruit' && goal.period === 'DAILY');
  const rings: { label: string; color: ColorName; value?: number; target: number; unit: string }[] = [
    { label: 'Protein', color: 'orange', value: n.proteinG, target: daily('proteinG') ?? DEFAULT.proteinG, unit: ' g' },
    { label: 'Carbs', color: 'maroon', value: n.carbsG, target: daily('carbsG') ?? (kcal * 0.55) / 4, unit: ' g' },
    { label: 'Fat', color: 'heart', value: n.fatG, target: daily('fatG') ?? (kcal * 0.25) / 9, unit: ' g' },
    fruit
      ? { label: 'Fruit', color: 'ok', value: fruit.progress.current, target: fruit.goal.target, unit: '' }
      : { label: 'Fibre', color: 'ok', value: n.fiberG, target: daily('fiberG') ?? DEFAULT.fiberG, unit: ' g' },
  ];
  return (
    <Card flat onPress={onPress}>
      <View style={styles.between}>
        <Text variant="heading">{title}</Text>
        <Text variant="small" color="muted">
          {num(Math.round(n.calories ?? 0))} / {num(kcal)} kcal
        </Text>
      </View>
      <View style={[styles.between, { marginTop: spacing.md }]}>
        {rings.map((r) => (
          <ProgressRing
            key={r.label}
            progress={(r.value ?? 0) / r.target}
            color={r.color}
            label={r.label}
            sublabel={`${num(Math.round(r.value ?? 0))}/${num(Math.round(r.target))}${r.unit}`}
          />
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
