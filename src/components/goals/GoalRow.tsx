import { router } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import { createElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Medal, Meter, RoundButton, Stepper, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { amountOf, checkIn, num, PERIOD_NOW, progressText, undoCheckIn, type GoalWithProgress } from '@/lib/goals';

import { goalIcon } from './look';

const PERIOD_STREAK = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month' } as const;

/** "5-day streak", from two in a row. */
export const streakText = ({ goal, progress }: GoalWithProgress) =>
  progress.streak < 2 ? null : `${progress.streak}-${PERIOD_STREAK[goal.period ?? 'DAILY']} streak`;

/** − and + for a habit: one tap counts one, − takes back today's last. */
export function CheckIn({ item }: { item: GoalWithProgress }) {
  const { goal, values, progress } = item;
  const failed = (e: unknown) => toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
  return (
    <Stepper
      label={goal.title}
      value={num(progress.current)}
      minusDisabled={(values[localDate()] ?? 0) <= 0}
      onMinus={() => void undoCheckIn(goal.id).catch(failed)}
      onPlus={() => void checkIn(goal.id).catch(failed)}
    />
  );
}

/** One goal in the list: where it stands, counted here (a habit) or from the meals. */
export function GoalRow({ item }: { item: GoalWithProgress }) {
  const { goal, progress: p } = item;
  const habit = goal.kind === 'HABIT';
  const open = () => router.push({ pathname: '/goal/[id]', params: { id: goal.id } });
  const note = [
    p.status === 'OVER' ? progressText(goal, p) : `${num(p.current)} of ${p.status === 'ACHIEVED' ? num(p.target) : amountOf(p.target, goal.unit)}`,
    p.status === 'ACHIEVED' ? 'Goal met' : habit ? streakText(item) : 'From meals',
    goal.period !== 'DAILY' && p.status !== 'OVER' && PERIOD_NOW[goal.period ?? 'DAILY'],
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${goal.title}, ${note}`}
          onPress={open}
          style={({ pressed }) => [styles.main, pressed && { opacity: 0.65 }]}>
          {createElement(Medal, { icon: goalIcon(goal.templateId) })}
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong" style={{ fontSize: 16 }} numberOfLines={2}>
              {goal.title}
            </Text>
            <Text variant="small" color={p.status === 'OVER' ? 'warn' : 'muted'}>
              {note}
            </Text>
          </View>
        </Pressable>
        {habit ? <CheckIn item={item} /> : <RoundButton icon={ArrowRight} tone="plain" label={`Open ${goal.title}`} onPress={open} />}
      </View>
      <View style={{ marginLeft: 55 }}>
        <Meter
          height={7}
          progress={p.current / p.target}
          color={p.status === 'ACHIEVED' ? 'ok' : p.status === 'OVER' ? 'warn' : habit ? 'orange' : 'maroon'}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 },
});
