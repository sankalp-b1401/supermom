import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Dashes, Text } from '@/components/ui';
import { addDays, periodWindow, sumDays, windowMet } from '@/lib/goal-progress';
import { num, type GoalWithProgress } from '@/lib/goals';
import { colors } from '@/theme/tokens';

const COUNT = { DAILY: 14, WEEKLY: 8, MONTHLY: 6 } as const;
const HEADING = { DAILY: 'Last 14 days', WEEKLY: 'Last 8 weeks', MONTHLY: 'Last 6 months' } as const;
const HEIGHT = 110;

type Bar = { start: string; end: string; amount: number | null };

const short = (day: string, options: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', options);
};

/** Columns for the last days, weeks or months, with the target as a line. Tap one to read it. */
export function History({ item, today, target }: { item: GoalWithProgress; today: string; target: string }) {
  const { goal, values } = item;
  const [picked, setPicked] = useState<string | null>(null);
  const period = goal.period ?? 'DAILY';

  const bars: Bar[] = [];
  let [start, end] = periodWindow(period, today);
  while (bars.length < COUNT[period]) {
    bars.unshift({ start, end, amount: sumDays(values, start, end) });
    [start, end] = periodWindow(period, addDays(start, -1));
  }
  const current = bars[bars.length - 1];
  const shown = bars.find((b) => b.start === picked) ?? current;
  const limit = goal.targetMax || goal.target;
  const top = Math.max(limit * 1.25, ...bars.map((b) => b.amount ?? 0)) || 1;

  const name = (b: Bar) => {
    if (period === 'MONTHLY') return short(b.start, { month: 'long', year: 'numeric' });
    if (period === 'WEEKLY')
      return `${short(b.start, { day: 'numeric', month: 'short' })} to ${short(b.end, { day: 'numeric', month: 'short' })}`;
    return b.start === today ? 'Today' : short(b.start, { weekday: 'short', day: 'numeric', month: 'short' });
  };
  const value = (b: Bar) => (b.amount == null ? 'nothing logged' : `${num(b.amount)} ${goal.unit ?? ''}`.trim());
  const rule = { comparator: goal.comparator ?? 'AT_LEAST', period, target: goal.target, targetMax: goal.targetMax };

  return (
    <View style={{ gap: 14 }}>
      <View style={styles.between}>
        <Text variant="heading">{HEADING[period]}</Text>
        <Text variant="small" color="muted">
          {target}
        </Text>
      </View>
      <View style={styles.plot}>
        {bars.map((b) => (
          <Pressable
            key={b.start}
            accessibilityRole="button"
            accessibilityLabel={`${name(b)}: ${value(b)}`}
            accessibilityState={{ selected: b === shown }}
            onPress={() => setPicked(b.start)}
            style={styles.slot}>
            <View
              style={[
                styles.bar,
                { height: b.amount ? Math.max(3, (b.amount / top) * HEIGHT) : 0 },
                b === shown && { backgroundColor: colors.orange },
              ]}
            />
          </Pressable>
        ))}
        <Dashes color={colors.muted} style={{ position: 'absolute', left: 0, right: 0, bottom: (limit / top) * HEIGHT }} />
      </View>
      <View style={styles.between}>
        <Text variant="small" color="muted">
          {short(bars[0].start, { day: 'numeric', month: 'short' })}
        </Text>
        {picked && (
          <Text variant="small" accessibilityLiveRegion="polite" style={{ fontWeight: '600' }}>
            {name(shown)} · {value(shown)}
            {shown !== current && windowMet(rule, shown.amount) ? ' · met' : ''}
          </Text>
        )}
        <Text variant="small" color="muted">
          {period === 'DAILY' ? 'Today' : period === 'WEEKLY' ? 'This week' : 'This month'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  plot: { height: HEIGHT, flexDirection: 'row', justifyContent: 'space-between' },
  slot: { flex: 1, height: HEIGHT, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '62%', maxWidth: 26, backgroundColor: colors.orangeSoft, borderTopLeftRadius: 5, borderTopRightRadius: 5 },
});
