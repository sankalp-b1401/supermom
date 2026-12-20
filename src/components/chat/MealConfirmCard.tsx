import { router } from 'expo-router';
import { ArrowRight, CircleCheck, CircleSlash } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Dashes, Link, Text } from '@/components/ui';
import { AgentError, answerCard, type CardState, type MealConfirm } from '@/lib/agent';
import { num } from '@/lib/goals';
import { amountLabel, dayLabel, loadDay, MEAL_LABEL } from '@/lib/meals';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

/** MEAL_LOG_CONFIRM: what Supermom understood they ate, as a receipt. Nothing is logged until "Log meal". */
export function MealConfirmCard({
  meal,
  actionId,
  state,
  locked,
  replaced,
  onState,
}: {
  meal: MealConfirm;
  actionId: string;
  state: CardState;
  locked: boolean;
  replaced: boolean;
  onState: (actionId: string, state: CardState) => void;
}) {
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openedAt] = useState(() => Date.now());
  const expired = state === 'EXPIRED' || (state === 'PENDING' && Date.parse(meal.expiresAt) < openedAt);
  const waiting = state === 'PENDING' && !expired && !replaced;
  const logged = state === 'CONFIRMED';

  const answer = async (what: 'confirm' | 'cancel') => {
    setBusy(what);
    setError(null);
    try {
      const now = await answerCard(actionId, what);
      onState(actionId, now);
      if (now === 'CONFIRMED') void loadDay(meal.date); // Home, the diary and the goals
    } catch (e) {
      if (e instanceof AgentError && e.status === 410) onState(actionId, 'EXPIRED');
      else setError(e instanceof Error ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const t = meal.totals;
  const Icon = logged ? CircleCheck : CircleSlash;
  return (
    <View style={styles.receipt}>
      <View style={[{ gap: 15 }, !waiting && !logged && { opacity: 0.6 }]}>
        <Text variant="eyebrow">{`${dayLabel(meal.date)} / ${MEAL_LABEL[meal.mealType]}`}</Text>
        {meal.items.map((i, n) => (
          <View key={n} style={styles.row}>
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              {i.name}
              <Text color="muted"> · {amountLabel(i)}</Text>
            </Text>
            <Text color={i.calories == null ? 'muted' : undefined}>{i.calories == null ? 'No data' : `${num(i.calories)} kcal`}</Text>
          </View>
        ))}
        <Dashes />
        <Text variant="label">
          {meal.items.every((i) => i.calories == null)
            ? 'No nutrition data'
            : `${num(t.calories)} kcal · ${num(t.proteinG)} g protein · ${num(t.carbsG)} g carbs · ${num(t.fatG)} g fat`}
        </Text>
      </View>
      {error && (
        <Text variant="small" color="warn" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {waiting ? (
        <View style={styles.actions}>
          <Button title="Not now" variant="secondary" grow disabled={locked || !!busy} loading={busy === 'cancel'} onPress={() => void answer('cancel')} />
          <Button title="Log meal" grow disabled={locked || !!busy} loading={busy === 'confirm'} onPress={() => void answer('confirm')} />
        </View>
      ) : (
        <View style={[styles.actions, { alignItems: 'center', minHeight: 44 }]}>
          <Icon size={19} strokeWidth={ICON_STROKE} color={logged ? colors.ok : colors.muted} />
          <Text variant="label" color={logged ? 'ok' : 'muted'} style={{ flex: 1 }}>
            {logged
              ? 'Logged'
              : state === 'CANCELLED'
                ? 'Not logged'
                : replaced
                  ? 'Replaced by a newer card'
                  : 'Expired. Ask again to log it'}
          </Text>
          {logged && <Link title="View meals" iconAfter={ArrowRight} onPress={() => router.navigate('/log')} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  receipt: {
    gap: 15,
    padding: 16,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.orange,
    backgroundColor: colors.cream2,
  },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  actions: { flexDirection: 'row', gap: 10 },
});
