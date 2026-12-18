import { CircleCheck, CircleSlash } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { AgentError, answerCard, type CardState, type MealConfirm } from '@/lib/agent';
import { num } from '@/lib/goals';
import { amountLabel, dayLabel, loadDay, MEAL_LABEL } from '@/lib/meals';
import { colors, spacing } from '@/theme/tokens';

import { cardBox } from './cardStyle';

/** MEAL_LOG_CONFIRM: what Supermom understood they ate. Nothing is logged until Confirm. */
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

  const answer = async (what: 'confirm' | 'cancel') => {
    setBusy(what);
    setError(null);
    try {
      const now = await answerCard(actionId, what);
      onState(actionId, now);
      if (now === 'CONFIRMED') void loadDay(meal.date); // Home's rings and the log
    } catch (e) {
      if (e instanceof AgentError && e.status === 410) onState(actionId, 'EXPIRED');
      else setError(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const t = meal.totals;
  return (
    <View style={[cardBox, { overflow: 'hidden' }]}>
      <View style={[styles.body, !waiting && state !== 'CONFIRMED' && { opacity: 0.6 }]}>
        <Text variant="caption" color="orange" style={styles.kicker}>
          {`${MEAL_LABEL[meal.mealType]} · ${dayLabel(meal.date)}`.toUpperCase()}
        </Text>
        {meal.items.map((i, n) => (
          <View key={n} style={styles.row}>
            <Text style={{ flex: 1 }}>
              {i.name}
              <Text color="muted"> · {amountLabel(i)}</Text>
            </Text>
            {i.calories != null && (
              <Text variant="small" color="muted">
                {num(i.calories)} kcal
              </Text>
            )}
          </View>
        ))}
        <View style={[styles.row, styles.total]}>
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            {num(t.calories)} kcal
          </Text>
          <Text variant="small" color="muted">
            {num(t.proteinG)} g protein · {num(t.carbsG)} g carbs · {num(t.fatG)} g fat
          </Text>
        </View>
        {error && (
          <Text variant="small" color="warn" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </View>
      {waiting ? (
        <View style={styles.actions}>
          {(['cancel', 'confirm'] as const).map((what, n) => (
            <Pressable
              key={what}
              accessibilityRole="button"
              disabled={locked || !!busy}
              onPress={() => void answer(what)}
              style={({ pressed }) => [styles.action, n > 0 && styles.divided, pressed && { backgroundColor: colors.cream2 }]}>
              {busy === what ? (
                <ActivityIndicator size="small" color={colors.maroon} />
              ) : (
                <Text variant="bodyStrong" color={locked || busy ? 'muted' : what === 'confirm' ? 'maroon' : 'ink'}>
                  {what === 'confirm' ? 'Confirm' : 'Not now'}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={[styles.actions, styles.done]}>
          {state === 'CONFIRMED' ? (
            <CircleCheck size={18} color={colors.ok} />
          ) : (
            <CircleSlash size={18} color={colors.muted} />
          )}
          <Text variant="bodyStrong" color={state === 'CONFIRMED' ? 'ok' : 'muted'}>
            {state === 'CONFIRMED'
              ? 'Logged'
              : state === 'CANCELLED'
                ? 'Not logged'
                : replaced
                  ? 'Replaced by a newer card'
                  : 'Expired. Ask again to log it'}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.md, gap: spacing.xs },
  kicker: { letterSpacing: 0.6 },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  total: {
    flexWrap: 'wrap',
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  actions: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 46 },
  divided: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
  done: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs, minHeight: 46 },
});
