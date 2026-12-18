import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { MealSheet } from '@/components/meals/MealSheet';
import { RecipePicker } from '@/components/meals/RecipePicker';
import { RingsCard } from '@/components/meals/RingsCard';
import { Screen } from '@/components/Screen';
import { ICON_STROKE } from '@/components/TabBar';
import { Button, Card, Input, Skeleton, Text, toast } from '@/components/ui';
import { addDays } from '@/lib/goal-progress';
import { useGoals, useToday } from '@/lib/goals';
import {
  amountLabel,
  dayLabel,
  dayNutrients,
  loadDay,
  logNutrients,
  MEAL_LABEL,
  MEAL_TYPES,
  mealTypeNow,
  parseQuickLog,
  recipeItem,
  useMealDay,
  type MealDraft,
  type MealLog,
} from '@/lib/meals';
import { colors, spacing } from '@/theme/tokens';

/** F6 Log: type what you ate or pick a recipe, and see the day's meals with its rings. */
export default function LogScreen() {
  const today = useToday();
  const [back, setBack] = useState(0); // days before today, so midnight moves "Today" along
  const date = addDays(today, -back);
  const day = useMealDay(date);
  const { items: goals } = useGoals();
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<MealDraft | null>(null);

  const logs = day?.logs ?? [];
  // A day gone by has no "meal of the moment": start from the first one not logged yet.
  const suggested = back ? (MEAL_TYPES.find((m) => !logs.some((l) => l.mealType === m)) ?? 'SNACK') : mealTypeNow();

  async function read() {
    setReading(true);
    try {
      const { items, mealType } = await parseQuickLog(text.trim());
      setDraft({ date, mealType: mealType ?? suggested, items, source: 'QUICK_TEXT' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
    } finally {
      setReading(false);
    }
  }

  const edit = (l: MealLog) =>
    setDraft({
      id: l.id,
      date: l.date,
      mealType: l.mealType ?? 'SNACK',
      items: (l.items ?? []).flatMap((i) => (i ? [i] : [])),
      source: l.source ?? 'QUICK_TEXT',
    });

  return (
    <Screen title="Meals">
      <View style={styles.days}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous day" hitSlop={10} onPress={() => setBack((b) => b + 1)}>
          <ChevronLeft size={22} strokeWidth={ICON_STROKE} color={colors.maroon} />
        </Pressable>
        <Text variant="bodyStrong">{dayLabel(date)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next day"
          hitSlop={10}
          disabled={!back}
          onPress={() => setBack((b) => b - 1)}>
          <ChevronRight size={22} strokeWidth={ICON_STROKE} color={back ? colors.maroon : colors.line} />
        </Pressable>
      </View>

      <Card flat style={{ gap: spacing.sm }}>
        <Input
          label="What did you eat?"
          value={text}
          onChangeText={setText}
          placeholder="2 rotis, dal, 1 katori dahi"
          maxLength={500}
          returnKeyType="done"
          onSubmitEditing={() => text.trim() && !reading && read()}
        />
        <View style={styles.actions}>
          <Button title="Add" onPress={read} loading={reading} disabled={!text.trim()} style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            onPress={() => setPicking(true)}
            style={({ pressed }) => [styles.fromBook, pressed && { opacity: 0.7 }]}>
            <BookOpen size={18} strokeWidth={ICON_STROKE} color={colors.maroon} />
            <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
              From my recipes
            </Text>
          </Pressable>
        </View>
      </Card>

      <RingsCard title={dayLabel(date)} nutrients={dayNutrients(logs)} goals={back ? goals.filter((g) => g.goal.kind === 'NUTRIENT') : goals} />

      {day?.status === 'error' ? (
        <Card flat style={{ gap: spacing.sm }}>
          <Text color="muted">{day.error}</Text>
          <Button title="Try again" size="sm" variant="secondary" onPress={() => loadDay(date)} />
        </Card>
      ) : day?.status !== 'ready' && !logs.length ? (
        <Skeleton height={72} />
      ) : logs.length ? (
        MEAL_TYPES.map((m) => <Meal key={m} title={MEAL_LABEL[m]} logs={logs.filter((l) => l.mealType === m)} onEdit={edit} />)
      ) : (
        <Text color="muted" align="center" style={{ padding: spacing.xl }}>
          Nothing logged {back ? 'this day' : 'yet today'}.
        </Text>
      )}

      <RecipePicker
        visible={picking}
        onClose={() => setPicking(false)}
        onPick={(r) => {
          setPicking(false);
          setDraft({ date, mealType: suggested, items: [recipeItem(r)], source: 'RECIPE' });
        }}
      />
      <MealSheet draft={draft} onClose={() => setDraft(null)} onSaved={() => draft?.source === 'QUICK_TEXT' && !draft.id && setText('')} />
    </Screen>
  );
}

function Meal({ title, logs, onEdit }: { title: string; logs: MealLog[]; onEdit: (l: MealLog) => void }) {
  if (!logs.length) return null;
  const total = Math.round(dayNutrients(logs)?.calories ?? 0);
  return (
    <Card flat padded={false}>
      <View style={styles.mealHead}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="small" color="muted">
          {total} kcal
        </Text>
      </View>
      {logs.map((l) => (
        <Pressable
          key={l.id}
          accessibilityRole="button"
          accessibilityHint="Opens this meal to change or delete it"
          onPress={() => onEdit(l)}
          style={({ pressed }) => [styles.log, pressed && { backgroundColor: colors.cream2 }]}>
          <View style={{ flex: 1 }}>
            {(l.items ?? []).map((i, n) =>
              i ? (
                <Text key={n} numberOfLines={1}>
                  {i.name} <Text color="muted">· {amountLabel(i)}</Text>
                </Text>
              ) : null,
            )}
          </View>
          <Text variant="small" color="muted">
            {Math.round(logNutrients(l).calories ?? 0)} kcal
          </Text>
          <ChevronRight size={16} strokeWidth={ICON_STROKE} color={colors.muted} />
        </Pressable>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fromBook: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, padding: spacing.md },
  mealHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', padding: spacing.lg, paddingBottom: spacing.sm },
  log: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
});
