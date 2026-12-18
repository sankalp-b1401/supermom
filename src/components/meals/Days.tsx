import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { RoundButton, Sheet, Text } from '@/components/ui';
import { addDays } from '@/lib/goal-progress';
import { colors } from '@/theme/tokens';

const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const asDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const weekday = (day: string) => (asDate(day).getDay() + 6) % 7; // Monday first
const spoken = (day: string) => asDate(day).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
export const monthLabel = (day: string, month: 'short' | 'long' = 'short') =>
  asDate(day).toLocaleDateString('en-IN', { month, year: 'numeric' });

/** The week around the chosen day. Days to come can't be opened. */
export function WeekStrip({ date, today, onPick }: { date: string; today: string; onPick: (day: string) => void }) {
  const monday = addDays(date, -weekday(date));
  return (
    <View style={styles.week}>
      {LETTERS.map((letter, i) => {
        const day = addDays(monday, i);
        const on = day === date;
        const later = day > today;
        return (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityLabel={`${spoken(day)}${day === today ? ', today' : ''}`}
            accessibilityState={{ selected: on, disabled: later }}
            disabled={later}
            onPress={() => onPick(day)}
            style={[styles.day, on && styles.dayOn, later && { opacity: 0.4 }]}>
            <Text variant="small" color={on ? 'cream' : 'muted'}>
              {letter}
            </Text>
            <Text variant="bodyStrong" color={on ? 'white' : day === today ? 'maroon' : 'ink'}>
              {Number(day.slice(8))}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A month to jump to any earlier day. */
export function MonthSheet({
  visible,
  date,
  today,
  onPick,
  onClose,
}: {
  visible: boolean;
  date: string;
  today: string;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Choose a day">
      {visible && <Month date={date} today={today} onPick={onPick} />}
    </Sheet>
  );
}

function Month({ date, today, onPick }: { date: string; today: string; onPick: (day: string) => void }) {
  const [first, setFirst] = useState(`${date.slice(0, 7)}-01`);
  const next = `${addDays(first, 31).slice(0, 7)}-01`;
  const days: (string | null)[] = Array.from({ length: weekday(first) }, () => null);
  for (let d = first; d < next; d = addDays(d, 1)) days.push(d);
  while (days.length % 7) days.push(null);
  return (
    <View>
      <View style={styles.month}>
        <RoundButton icon={ChevronLeft} label="Earlier month" onPress={() => setFirst(`${addDays(first, -1).slice(0, 7)}-01`)} />
        <Text variant="dish" color="burgundy" align="center" style={{ flex: 1 }}>
          {monthLabel(first, 'long')}
        </Text>
        <RoundButton icon={ChevronRight} label="Later month" disabled={next > today} onPress={() => setFirst(next)} />
      </View>
      <View style={styles.grid}>
        {LETTERS.map((l, i) => (
          <View key={i} style={styles.cell}>
            <Text variant="small" color="muted">
              {l}
            </Text>
          </View>
        ))}
        {days.map((d, i) => (
          <View key={i} style={styles.cell}>
            {d && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={spoken(d)}
                accessibilityState={{ selected: d === date, disabled: d > today }}
                disabled={d > today}
                onPress={() => onPick(d)}
                style={[styles.date, d === date && styles.dayOn, d > today && { opacity: 0.35 }]}>
                <Text variant="label" color={d === date ? 'white' : d === today ? 'maroon' : 'ink'}>
                  {Number(d.slice(8))}
                </Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { flex: 1, maxWidth: 44, minHeight: 64, borderRadius: 23, alignItems: 'center', justifyContent: 'center', gap: 5 },
  dayOn: { backgroundColor: colors.maroon },
  month: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: 46, alignItems: 'center', justifyContent: 'center' },
  date: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
