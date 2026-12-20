import { router } from 'expo-router';
import { ArrowRight, Plus } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Button, Link, Text } from '@/components/ui';
import type { MealsLogged } from '@/lib/agent';
import { num } from '@/lib/goals';
import { dayLabel, MEAL_LABEL } from '@/lib/meals';
import { colors, radii } from '@/theme/tokens';

/** MEALS_LOGGED: what was in the diary when Supermom answered. Nothing here can be logged again; "Add a meal" is for more. */
export function LoggedCard({ logged, onAdd }: { logged: MealsLogged; onAdd?: () => void }) {
  const total = logged.meals.reduce((sum, m) => sum + m.calories, 0);
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text variant="eyebrow" style={{ flex: 1 }}>{`${dayLabel(logged.date)} / Logged so far`}</Text>
        {total > 0 && <Text variant="small">{num(total)} kcal</Text>}
      </View>
      {logged.meals.map((m, i) => (
        <View key={i} style={styles.row}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{MEAL_LABEL[m.mealType]}</Text>
            <Text variant="small" color="muted">
              {m.foods.join(', ')}
            </Text>
          </View>
          <Text color="muted">{m.calories ? num(m.calories) : '–'}</Text>
        </View>
      ))}
      {!logged.meals.length && <Text color="muted">Nothing logged yet.</Text>}
      <View style={styles.row}>
        {onAdd && <Button title="Add a meal" icon={Plus} grow onPress={onAdd} />}
        {logged.meals.length > 0 && <Link title="View meals" iconAfter={ArrowRight} onPress={() => router.navigate('/log')} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 15, padding: 16, borderRadius: radii.xl, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.cream2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
