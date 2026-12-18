import { Plus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { goalIcon } from '@/components/goals/look';
import { NotificationNotice } from '@/components/goals/NotificationNotice';
import { ReminderRow } from '@/components/goals/Reminders';
import { ReminderSheet } from '@/components/goals/ReminderSheet';
import { Mast, Page, TopBar } from '@/components/Page';
import { Button, Disclosure, Recovery, Skeleton, Text } from '@/components/ui';
import { useGoals, useToday } from '@/lib/goals';
import { isOver, loadReminders, useReminders, type Reminder, type ReminderDraft } from '@/lib/reminders';

const NEW: ReminderDraft = { title: '', schedule: { type: 'ONCE' } };

/** "Today, 19 December", "Tomorrow, 20 December", "Monday, 22 December". */
function dayHeading(at: Date, today: string) {
  const [y, m, d] = today.split('-').map(Number);
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - new Date(y, m - 1, d).getTime()) / 86_400_000);
  const name = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : at.toLocaleDateString('en-IN', { weekday: 'long' });
  return `${name}, ${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}`;
}

/** F8: every reminder in one place, with or without a goal: repeating ones, then the one-time ones by day. */
export default function RemindersScreen() {
  const { items, status, error } = useReminders();
  const goals = useGoals().items;
  const today = useToday();
  const [draft, setDraft] = useState<ReminderDraft | null>(null);
  useEffect(() => {
    void loadReminders();
  }, []);

  const repeating = items.filter((r) => r.schedule.type !== 'ONCE');
  const once = items.filter((r) => r.schedule.type === 'ONCE').sort((a, b) => (a.schedule.at ?? '').localeCompare(b.schedule.at ?? ''));
  const done = once.filter((r) => isOver(r)).reverse();
  const byDay = new Map<string, Reminder[]>();
  for (const r of once) {
    if (isOver(r)) continue;
    const key = dayHeading(new Date(r.schedule.at!), today);
    byDay.set(key, [...(byDay.get(key) ?? []), r]);
  }
  const row = (r: Reminder) => {
    const goal = r.goalId && goals.find((g) => g.goal.id === r.goalId)?.goal;
    return <ReminderRow key={r.id} reminder={r} icon={goal ? goalIcon(goal.templateId) : undefined} onEdit={setDraft} />;
  };

  return (
    <View style={{ flex: 1 }}>
      <Page
        top={<TopBar label="Goals" />}
        header={<Mast eyebrow="Your schedule" title="Reminders" art="timer" />}
        footer={<Button title="Add reminder" icon={Plus} fullWidth onPress={() => setDraft(NEW)} />}>
        {items.length > 0 && <NotificationNotice />}
        {repeating.length > 0 && (
          <View style={{ gap: 8 }}>
            <Text variant="eyebrow">Repeating</Text>
            {repeating.map(row)}
          </View>
        )}
        {[...byDay].map(([day, list]) => (
          <View key={day} style={{ gap: 8 }}>
            <Text variant="eyebrow">{day}</Text>
            {list.map(row)}
          </View>
        ))}
        {done.length > 0 && <Disclosure title={`Completed · ${done.length}`}>{done.map(row)}</Disclosure>}
        {!items.length &&
          (status === 'ready' ? (
            <View style={{ gap: 6, paddingTop: 12 }}>
              <Text variant="heading" align="center">
                No reminders yet
              </Text>
              <Text color="muted" align="center">
                Add one here, or open a goal to get nudges for it.
              </Text>
            </View>
          ) : status === 'error' ? (
            <Recovery art="timer" title="Reminders unavailable" message={error ?? 'Check your connection and try again.'} onRetry={() => void loadReminders()} />
          ) : (
            <>
              <Skeleton height={62} />
              <Skeleton height={62} />
            </>
          ))}
      </Page>
      <ReminderSheet draft={draft} onClose={() => setDraft(null)} />
    </View>
  );
}
