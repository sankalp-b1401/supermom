import { router } from 'expo-router';
import { ArrowRight, CircleCheck, CircleSlash } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Chip, Chips, Link, Stepper, Text } from '@/components/ui';
import { AgentError, answerCard, splitMeals, type CardState, type MealSplit } from '@/lib/agent';
import { num } from '@/lib/goals';
import { amountLabel, amountOf, dayLabel, formatAmount, loadDay, MEAL_LABEL, MEAL_TYPES, mealTypeNow, type MealItem, type MealType } from '@/lib/meals';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

type Plan = Partial<Record<MealType, number[]>>;
const round = (n: number) => Math.round(n * 100) / 100;

/** Rotis move one at a time, a katori by halves, grams by tens. */
function stepOf(i: MealItem) {
  const total = amountOf(i);
  if (i.unit === 'G' || i.unit === 'ML') return total >= 100 ? 50 : 10;
  return (i.kind === 'FOOD' && (!i.unit || i.unit === 'PIECE' || i.unit === 'SLICE') && Number.isInteger(total)) ? 1 : 0.5;
}

/** Every item shared as evenly as its steps allow, as a starting point. */
function evenly(items: MealItem[], meals: MealType[]): Plan {
  const plan: Plan = Object.fromEntries(meals.map((m) => [m, items.map(() => 0)]));
  items.forEach((item, at) => {
    const total = amountOf(item);
    const step = stepOf(item);
    const steps = Math.floor(total / step);
    meals.forEach((m, k) => (plan[m]![at] = (Math.floor(steps / meals.length) + (k < steps % meals.length ? 1 : 0)) * step));
    if (meals.length) plan[meals[0]]![at] = round(plan[meals[0]]![at] + total - steps * step);
  });
  return plan;
}

/**
 * MEAL_SPLIT: food that looks like more than one meal. They say whether it was one meal or several, pick which, and move
 * amounts between meals until everything is placed. Nothing is logged until they tap the button.
 */
export function MealSplitCard({
  split,
  actionId,
  state,
  locked,
  replaced,
  onState,
  onSplit,
}: {
  split: MealSplit;
  actionId: string;
  state: CardState;
  locked: boolean;
  replaced: boolean;
  onState: (actionId: string, state: CardState) => void;
  onSplit: (split: MealSplit) => void;
}) {
  const { items } = split;
  const [mode, setMode] = useState<'one' | 'split' | null>(null);
  const [plan, setPlan] = useState<Plan>({});
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openedAt] = useState(() => Date.now());
  const expired = state === 'EXPIRED' || (state === 'PENDING' && Date.parse(split.expiresAt) < openedAt);

  const chosen = MEAL_TYPES.filter((m) => plan[m]);
  const left = items.map((i, at) => round(amountOf(i) - chosen.reduce((sum, m) => sum + plan[m]![at], 0)));
  const open = items.flatMap((i, at) => (left[at] > 0 ? [`${amountLabel(withCount(i, left[at]))} ${i.name}`] : []));
  const filled = chosen.filter((m) => plan[m]!.some((n) => n > 0));
  const ready = filled.length > 0 && !open.length && (mode === 'one' || filled.length > 1);

  const pickMode = (next: 'one' | 'split') => {
    setMode(next);
    setPlan(evenly(items, next === 'one' ? [mealTypeNow()] : ['LUNCH', 'DINNER']));
  };
  const pickMeal = (m: MealType) => {
    if (mode === 'one') return setPlan(evenly(items, [m]));
    setPlan(evenly(items, MEAL_TYPES.filter((x) => (x === m ? !plan[x] : plan[x]))));
  };
  const move = (m: MealType, at: number, by: number) =>
    setPlan((p) => ({ ...p, [m]: p[m]!.map((n, k) => (k === at ? round(Math.max(0, n + by)) : n)) }));

  const answer = async (what: 'confirm' | 'cancel') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'cancel') onState(actionId, await answerCard(actionId, 'cancel'));
      else {
        onSplit({ ...split, meals: await splitMeals(actionId, plan) });
        void loadDay(split.date); // Home, the diary and the goals
      }
    } catch (e) {
      if (e instanceof AgentError && e.status === 410) onState(actionId, 'EXPIRED');
      else setError(e instanceof Error ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  if (state !== 'PENDING' || expired || replaced) {
    const done = state === 'CONFIRMED';
    const Icon = done ? CircleCheck : CircleSlash;
    return (
      <View style={styles.card}>
        {done &&
          MEAL_TYPES.filter((m) => split.meals?.[m]).map((m) => (
            <View key={m} style={{ gap: 3 }}>
              <Text variant="bodyStrong">{MEAL_LABEL[m]}</Text>
              <Text variant="small" color="muted">
                {items.flatMap((i, at) => (split.meals![m]![at] > 0 ? [`${amountLabel(withCount(i, split.meals![m]![at]))} ${i.name}`] : [])).join(', ')}
              </Text>
            </View>
          ))}
        <View style={styles.row}>
          <Icon size={19} strokeWidth={ICON_STROKE} color={done ? colors.ok : colors.muted} />
          <Text variant="label" color={done ? 'ok' : 'muted'} style={{ flex: 1 }}>
            {done ? 'Logged' : state === 'CANCELLED' ? 'Not logged' : replaced ? 'Replaced by a newer card' : 'Expired. Ask again to log it'}
          </Text>
          {done && <Link title="View meals" iconAfter={ArrowRight} onPress={() => router.navigate('/log')} />}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <View style={{ gap: 4 }}>
        <Text variant="eyebrow">{dayLabel(split.date)}</Text>
        <Text variant="bodyStrong">{items.map((i) => `${amountLabel(i)} ${i.name}`).join(', ')}</Text>
        {split.totals.calories > 0 && (
          <Text variant="small" color="muted">
            {num(split.totals.calories)} kcal in all
          </Text>
        )}
      </View>
      <Chips>
        <Chip small label="All in one meal" selected={mode === 'one'} disabled={!!busy} onPress={() => pickMode('one')} />
        <Chip small label="Split into meals" selected={mode === 'split'} disabled={!!busy} onPress={() => pickMode('split')} />
      </Chips>
      {mode && (
        <View style={{ gap: 8 }}>
          <Text variant="label">{mode === 'one' ? 'Which meal?' : 'Which meals?'}</Text>
          <Chips>
            {MEAL_TYPES.map((m) => (
              <Chip key={m} small multi={mode === 'split'} label={MEAL_LABEL[m]} selected={!!plan[m]} disabled={!!busy} onPress={() => pickMeal(m)} />
            ))}
          </Chips>
        </View>
      )}
      {mode === 'split' &&
        chosen.map((m) => (
          <View key={m} style={styles.meal}>
            <Text variant="bodyStrong" color="maroon">
              {MEAL_LABEL[m]}
            </Text>
            {items.map((i, at) => (
              <View key={at} style={styles.row}>
                <Text style={{ flex: 1 }}>{i.name}</Text>
                <Stepper
                  label={`${i.name} at ${MEAL_LABEL[m].toLowerCase()}`}
                  value={formatAmount(plan[m]![at])}
                  minusDisabled={!!busy || plan[m]![at] <= 0}
                  plusDisabled={!!busy || left[at] <= 0}
                  onMinus={() => move(m, at, -Math.min(stepOf(i), plan[m]![at]))}
                  onPlus={() => move(m, at, Math.min(stepOf(i), left[at]))}
                />
              </View>
            ))}
          </View>
        ))}
      {mode === 'split' && (open.length > 0 || filled.length < 2) && (
        <Text variant="small" color="warn" accessibilityLiveRegion="polite">
          {open.length && chosen.length ? `Still to place: ${open.join(', ')}` : 'Choose at least two meals'}
        </Text>
      )}
      {error && (
        <Text variant="small" color="warn" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <View style={styles.row}>
        <Button title="Not now" variant="secondary" grow disabled={locked || !!busy} loading={busy === 'cancel'} onPress={() => void answer('cancel')} />
        <Button
          title={mode === 'split' && filled.length > 1 ? `Log ${filled.length} meals` : 'Log meal'}
          grow
          disabled={locked || !!busy || !ready}
          loading={busy === 'confirm'}
          onPress={() => void answer('confirm')}
        />
      </View>
    </View>
  );
}

const withCount = (i: MealItem, n: number): MealItem => (i.kind === 'RECIPE' ? { ...i, servings: n } : { ...i, quantity: n });

const styles = StyleSheet.create({
  card: { gap: 15, padding: 16, borderRadius: radii.xl, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.orange, backgroundColor: colors.cream2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  meal: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line },
});
