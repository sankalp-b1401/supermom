import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NotificationNotice } from '@/components/goals/NotificationNotice';
import { ReminderRow } from '@/components/goals/Reminders';
import { ReminderSheet } from '@/components/goals/ReminderSheet';
import { Button, Card, EmptyState, Skeleton, Text } from '@/components/ui';
import { useGoals } from '@/lib/goals';
import { loadReminders, useReminders, type ReminderDraft } from '@/lib/reminders';
import { spacing } from '@/theme/tokens';

const NEW: ReminderDraft = { title: '', schedule: { type: 'ONCE' } };

/** F8: every reminder in one place, with or without a goal ("Soak the rajma tonight"). */
export default function RemindersScreen() {
  const insets = useSafeAreaInsets();
  const { items, status, error } = useReminders();
  const goals = useGoals().items;
  const [draft, setDraft] = useState<ReminderDraft | null>(null);
  useEffect(() => {
    void loadReminders();
  }, []);

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
      {status === 'error' && (
        <Card flat style={{ gap: spacing.sm }}>
          <Text color="muted">{error}</Text>
          <Button title="Try again" size="sm" variant="secondary" onPress={() => void loadReminders()} />
        </Card>
      )}
      {items.length ? (
        <>
          <NotificationNotice />
          <Card flat style={{ gap: spacing.xs }}>
            {items.map((r) => (
              <ReminderRow key={r.id} reminder={r} note={goals.find((g) => g.goal.id === r.goalId)?.goal.title} onEdit={setDraft} />
            ))}
          </Card>
          <Button title="New reminder" icon="add" variant="secondary" fullWidth onPress={() => setDraft(NEW)} />
        </>
      ) : status === 'ready' ? (
        <EmptyState
          title="No reminders yet"
          message="Open a goal to get nudges for it, or ask me to remind you once, like soaking rajma tonight."
          actionLabel="New reminder"
          onAction={() => setDraft(NEW)}
        />
      ) : status !== 'error' ? (
        <Skeleton height={120} />
      ) : null}
      <ReminderSheet draft={draft} onClose={() => setDraft(null)} />
    </ScrollView>
  );
}
