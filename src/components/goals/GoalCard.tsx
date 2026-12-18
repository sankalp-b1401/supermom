import { router } from 'expo-router';
import { Check, Flame, Minus, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card, ProgressRing, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { checkIn, num, progressText, undoCheckIn, type GoalWithProgress } from '@/lib/goals';
import { colors, spacing } from '@/theme/tokens';

import { STATUS_COLOR } from './look';

const PERIOD_STREAK = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month' } as const;

/** "5-day streak", from two in a row. */
export function Streak({ item }: { item: GoalWithProgress }) {
  const n = item.progress.streak;
  if (n < 2) return null;
  return (
    <View style={styles.streak}>
      <Flame size={14} strokeWidth={2} color={colors.orange} />
      <Text variant="caption" color="maroonInk" style={{ fontWeight: '700' }}>
        {n}-{PERIOD_STREAK[item.goal.period ?? 'DAILY']} streak
      </Text>
    </View>
  );
}

/** − and + for a habit: one tap counts one, − takes back today's last. */
export function CheckInButtons({ item }: { item: GoalWithProgress }) {
  const { goal, values } = item;
  const failed = (e: unknown) => toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
  const some = (values[localDate()] ?? 0) > 0;
  return (
    <View style={styles.buttons}>
      {some && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Take back one, ${goal.title}`}
          hitSlop={6}
          onPress={() => undoCheckIn(goal.id).catch(failed)}
          style={({ pressed }) => [styles.minus, pressed && { backgroundColor: colors.cream2 }]}>
          <Minus size={18} strokeWidth={2} color={colors.maroon} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add one, ${goal.title}`}
        hitSlop={6}
        onPress={() => checkIn(goal.id).catch(failed)}
        style={({ pressed }) => [styles.plus, pressed && { backgroundColor: colors.maroonInk }]}>
        <Plus size={20} strokeWidth={2.25} color={colors.white} />
      </Pressable>
    </View>
  );
}

export function GoalCard({ item }: { item: GoalWithProgress }) {
  const { goal, progress: p } = item;
  return (
    <Card flat padded={false} style={styles.card}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/goal/[id]', params: { id: goal.id } })}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.7 }]}>
        <ProgressRing
          size={60}
          stroke={7}
          progress={p.current / p.target}
          color={STATUS_COLOR[p.status]}
          label={num(p.current)}
          sublabel={`of ${num(p.target)}`}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {goal.title}
          </Text>
          <View style={styles.status}>
            {p.status === 'ACHIEVED' && <Check size={14} strokeWidth={2.5} color={colors.ok} />}
            <Text variant="small" color={p.status === 'ACHIEVED' ? 'ok' : p.status === 'OVER' ? 'warn' : 'muted'}>
              {progressText(goal, p)}
            </Text>
          </View>
          <Streak item={item} />
        </View>
      </Pressable>
      {goal.kind === 'HABIT' && <CheckInButtons item={item} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', paddingRight: spacing.lg },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  minus: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plus: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.maroon,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
