import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CheckInButtons, Streak } from '@/components/goals/GoalCard';
import { History } from '@/components/goals/History';
import { GoalReminders } from '@/components/goals/Reminders';
import { STATUS_COLOR } from '@/components/goals/look';
import { Button, Card, EmptyState, ProgressRing, Sheet, Skeleton, Text, toast } from '@/components/ui';
import { deleteGoal, goalRuleText, isMicro, num, progressText, TEMPLATES, useGoals, useToday } from '@/lib/goals';
import { spacing } from '@/theme/tokens';

/** One goal: where it stands, how it's pacing, its streak and its history. */
export default function GoalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { items, status } = useGoals();
  const today = useToday();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const item = items.find((i) => i.goal.id === id);

  if (!item) {
    return status === 'ready' || status === 'error' ? (
      <EmptyState
        title="This goal is gone"
        message="It may have been deleted."
        actionLabel="See my goals"
        onAction={() => router.navigate('/goals')}
      />
    ) : (
      <View style={styles.content}>
        <Skeleton height={140} />
      </View>
    );
  }
  const { goal, progress: p } = item;
  const unit = goal.unit ? ` ${goal.unit}` : '';
  const why = TEMPLATES.find((t) => t.templateId === goal.templateId)?.why;
  const micro = isMicro(goal.nutrientKey);
  const pace = goal.comparator !== 'AT_MOST' && (p.status === 'ON_TRACK' || p.status === 'BEHIND') && p.expectedByNow > 0;

  async function remove() {
    setBusy(true);
    try {
      await deleteGoal(goal.id);
      setConfirm(false);
      router.back();
      toast('Goal deleted');
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
      <Stack.Screen options={{ title: goal.title }} />
      <Card flat style={styles.top}>
        <ProgressRing
          size={96}
          stroke={10}
          progress={p.current / p.target}
          color={STATUS_COLOR[p.status]}
          label={num(p.current)}
          sublabel={`of ${num(p.target)}${unit}`}
        />
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Text variant="bodyStrong" color={p.status === 'ACHIEVED' ? 'ok' : p.status === 'OVER' ? 'warn' : 'ink'}>
            {progressText(goal, p)}
          </Text>
          <Text variant="small" color="muted">
            {goalRuleText(goal)}
          </Text>
          {pace && (
            <Text variant="small" color="muted">
              An even pace would be {num(p.expectedByNow)}
              {unit} by now.
            </Text>
          )}
          <Streak item={item} />
        </View>
        {goal.kind === 'HABIT' && <CheckInButtons item={item} />}
      </Card>

      <Card flat>
        <History item={item} today={today} />
      </Card>

      <GoalReminders goal={goal} />

      {(why || micro) && (
        <Card flat tone="cream" style={{ gap: spacing.sm }}>
          {why && <Text variant="small">{why}</Text>}
          {micro && (
            <Text variant="small" color="muted">
              Vitamins and minerals are estimates: some foods have no reference data, so the real amount may be a little
              higher.
            </Text>
          )}
        </Card>
      )}

      <Button
        title="Edit goal"
        variant="secondary"
        fullWidth
        onPress={() => router.push({ pathname: '/goal/edit', params: { id: goal.id } })}
      />
      <Button title="Delete goal" variant="ghost" fullWidth onPress={() => setConfirm(true)} />

      <Sheet visible={confirm} onClose={() => setConfirm(false)} title={`Delete "${goal.title}"?`}>
        <Text color="muted">
          {goal.kind === 'HABIT'
            ? "Its check-ins and reminders are deleted too. This can't be undone."
            : "Its reminders go too. Your logged meals stay. This can't be undone."}
        </Text>
        <Button title="Delete goal" fullWidth loading={busy} onPress={remove} />
        <Button title="Keep it" variant="ghost" fullWidth onPress={() => setConfirm(false)} />
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
});
