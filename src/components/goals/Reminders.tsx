import { Bell, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Disclosure, Link, Medal, Text, toast, Toggle } from '@/components/ui';
import type { Goal } from '@/lib/goals';
import { enableNotifications } from '@/lib/notifications';
import {
  isOver,
  loadReminders,
  reminderTime,
  saveReminder,
  scheduleText,
  suggestedReminder,
  useReminders,
  type Reminder,
  type ReminderDraft,
} from '@/lib/reminders';

import { NotificationNotice } from './NotificationNotice';
import { ReminderSheet } from './ReminderSheet';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One reminder: when and what, with a switch to pause it. Tap to edit. */
export function ReminderRow({ reminder: r, icon = Bell, onEdit }: { reminder: Reminder; icon?: LucideIcon; onEdit: (r: ReminderDraft) => void }) {
  const [busy, setBusy] = useState(false);
  const over = isOver(r);
  const when = reminderTime(r.schedule);

  async function toggle(enabled: boolean) {
    if (over) return onEdit(r); // its time has passed: pick a new one
    setBusy(true);
    try {
      await saveReminder({ ...r, enabled });
    } catch (e) {
      toast({ message: errText(e), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit reminder ${r.title}, ${over ? 'done' : scheduleText(r.schedule)}`}
        onPress={() => onEdit(r)}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.65 }]}>
        <Medal icon={icon} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant={over ? 'bodyStrong' : 'dish'} color={r.enabled || over ? 'ink' : 'muted'} numberOfLines={2}>
            {over ? r.title : when.time}
          </Text>
          <Text variant="small" color="muted" numberOfLines={2}>
            {over ? 'Done' : [r.title, when.days].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </Pressable>
      <Toggle label={`${r.title} on`} value={!!r.enabled && !over} disabled={busy} onChange={(on) => void toggle(on)} />
    </View>
  );
}

/** On a goal's page: its reminders, or the one Supermom suggests, accepted with one tap. */
export function GoalReminders({ goal }: { goal: Goal }) {
  const { items, status, error } = useReminders();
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
      toast({ message: errText(e), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Disclosure title="Reminders" open>
        {status === 'error' ? (
          <>
            <Text color="muted">{error}</Text>
            <Link title="Try again" align="left" onPress={() => void loadReminders()} />
          </>
        ) : status !== 'ready' ? (
          <Text color="muted">Loading…</Text>
        ) : mine.length ? (
          <>
            <NotificationNotice />
            {mine.map((r) => (
              <ReminderRow key={r.id} reminder={r} onEdit={setDraft} />
            ))}
            <Link title="Add another" align="left" onPress={() => setDraft(suggestion)} />
          </>
        ) : (
          <>
            <Text color="muted">
              {suggestion.title} {scheduleText(suggestion.schedule).replace(/^E/, 'e')}.
            </Text>
            <Text variant="small" color="muted">
              Skipped if you reach your target.
            </Text>
            <View style={styles.actions}>
              <Button title="Remind me" grow loading={busy} onPress={() => void accept()} />
              <Button title="Change" variant="secondary" grow disabled={busy} onPress={() => setDraft(suggestion)} />
            </View>
          </>
        )}
      </Disclosure>
      <ReminderSheet draft={draft} onClose={() => setDraft(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 70 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 4 },
});
