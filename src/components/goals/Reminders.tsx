import { Bell } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { ICON_STROKE } from '@/components/TabBar';
import { Button, Card, Text, toast } from '@/components/ui';
import type { Goal } from '@/lib/goals';
import { enableNotifications } from '@/lib/notifications';
import {
  loadReminders,
  saveReminder,
  scheduleText,
  suggestedReminder,
  useReminders,
  type Reminder,
  type ReminderDraft,
} from '@/lib/reminders';
import { colors, spacing } from '@/theme/tokens';

import { NotificationNotice } from './NotificationNotice';
import { ReminderSheet } from './ReminderSheet';

/** One reminder: what and when, with a switch to pause it. Tap to edit. */
export function ReminderRow({ reminder: r, note, onEdit }: { reminder: Reminder; note?: string; onEdit: (r: ReminderDraft) => void }) {
  const [busy, setBusy] = useState(false);
  const over = r.schedule.type === 'ONCE' && !r.enabled;

  async function toggle(enabled: boolean) {
    if (over) return onEdit(r); // its time has passed: pick a new one
    setBusy(true);
    try {
      await saveReminder({ ...r, enabled });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit reminder ${r.title}`}
        onPress={() => onEdit(r)}
        style={({ pressed }) => [styles.text, pressed && { opacity: 0.7 }]}>
        <Text numberOfLines={1} color={r.enabled ? 'ink' : 'muted'}>
          {r.title}
        </Text>
        <Text variant="small" color="muted">
          {over ? 'Done' : scheduleText(r.schedule)}
          {note ? ` · ${note}` : ''}
        </Text>
      </Pressable>
      <Switch
        accessibilityLabel={`${r.title} on`}
        value={!!r.enabled}
        disabled={busy}
        onValueChange={toggle}
        trackColor={{ true: colors.maroon, false: colors.line }}
        thumbColor={colors.white}
      />
    </View>
  );
}

/** On a goal's page: its reminders, or the one Supermom suggests, accepted with one tap. */
export function GoalReminders({ goal }: { goal: Goal }) {
  const { items, status } = useReminders();
  const [draft, setDraft] = useState<ReminderDraft | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadReminders();
  }, []);
  const mine = items.filter((r) => r.goalId === goal.id);
  const suggestion = suggestedReminder(goal);

  async function accept() {
    setBusy(true);
    try {
      await saveReminder(suggestion);
      toast({ message: 'Reminder set', kind: 'success' });
      void enableNotifications();
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  if (status !== 'ready') return null;
  return (
    <Card flat style={{ gap: spacing.sm }}>
      <View style={styles.head}>
        <Bell size={18} strokeWidth={ICON_STROKE} color={colors.maroon} />
        <Text variant="bodyStrong">{mine.length ? 'Reminders' : 'Want a nudge?'}</Text>
      </View>
      {mine.length ? (
        <>
          <NotificationNotice />
          {mine.map((r) => (
            <ReminderRow key={r.id} reminder={r} onEdit={setDraft} />
          ))}
          <Button title="Add another" variant="ghost" size="sm" onPress={() => setDraft(suggestion)} />
        </>
      ) : (
        <>
          <Text color="muted">
            “{suggestion.title}” {scheduleText(suggestion.schedule).replace(/^E/, 'e')}. I’ll skip it when you’ve already met
            the goal.
          </Text>
          <View style={styles.actions}>
            <Button title="Remind me" size="sm" loading={busy} onPress={accept} />
            <Button title="Change it" size="sm" variant="ghost" disabled={busy} onPress={() => setDraft(suggestion)} />
          </View>
        </>
      )}
      <ReminderSheet draft={draft} onClose={() => setDraft(null)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  text: { flex: 1, gap: 2, paddingVertical: spacing.xs },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
