import { useState } from 'react';
import { ScrollView, StyleSheet, Switch, View } from 'react-native';

import { Button, Chip, Input, Sheet, Stepper, Text, toast } from '@/components/ui';
import { enableNotifications } from '@/lib/notifications';
import {
  clock,
  DAY_NAMES,
  removeReminder,
  saveReminder,
  toMinutes,
  toTime,
  type ReminderDraft,
  type ScheduleSpec,
} from '@/lib/reminders';
import { colors, spacing } from '@/theme/tokens';

type Kind = ScheduleSpec['type'];
const KINDS: [Kind, string][] = [
  ['DAILY', 'Every day'],
  ['WEEKLY', 'Some days'],
  ['INTERVAL', 'Through the day'],
];
const COMMON = ['08:00', '13:00', '18:00', '20:00'];
const DAY = 24 * 60;

/** The time with − and + (15 minutes at a time, or `step`). */
function TimeStepper({ label, value, step = 15, onChange }: { label: string; value: string; step?: number; onChange: (t: string) => void }) {
  const move = (by: number) => onChange(toTime((toMinutes(value) + by + DAY) % DAY));
  return (
    <View style={styles.line}>
      <Text variant="small" color="muted" style={{ flex: 1, fontWeight: '600' }}>
        {label}
      </Text>
      <Stepper label={label} value={clock(value)} onMinus={() => move(-step)} onPlus={() => move(step)} />
    </View>
  );
}

/** Create or edit a reminder. `draft` null = closed. A reminder with no goal can also be for one time only. */
export function ReminderSheet({ draft, onClose }: { draft: ReminderDraft | null; onClose: () => void }) {
  return (
    <Sheet visible={!!draft} onClose={onClose} title={draft?.id ? 'Edit reminder' : 'New reminder'}>
      {draft && <Editor key={draft.id ?? 'new'} draft={draft} onClose={onClose} />}
    </Sheet>
  );
}

function Editor({ draft, onClose }: { draft: ReminderDraft; onClose: () => void }) {
  const s = draft.schedule;
  const once = s.at ? new Date(s.at) : null;
  const [title, setTitle] = useState(draft.title);
  const [kind, setKind] = useState<Kind>(s.type ?? 'DAILY');
  const [time, setTime] = useState(once ? toTime(once.getHours() * 60 + once.getMinutes()) : (s.times?.[0] ?? '18:00'));
  const [days, setDays] = useState<number[]>(s.daysOfWeek?.length ? s.daysOfWeek : [1, 2, 3, 4, 5]);
  const [every, setEvery] = useState(s.intervalMinutes ?? 120);
  const [from, setFrom] = useState(s.windowStart ?? '09:00');
  const [to, setTo] = useState(s.windowEnd ?? '21:00');
  const [tomorrow, setTomorrow] = useState(!!once && once.toDateString() !== new Date().toDateString());
  const [skip, setSkip] = useState(draft.smartSkip !== false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);

  function schedule(): ScheduleSpec {
    if (kind === 'INTERVAL') return { type: kind, intervalMinutes: every, windowStart: from, windowEnd: to };
    if (kind === 'ONCE') {
      const at = new Date();
      at.setDate(at.getDate() + (tomorrow ? 1 : 0));
      at.setHours(0, toMinutes(time), 0, 0);
      return { type: kind, at: at.toISOString() };
    }
    // Extra times set elsewhere (the Ask chat) survive an edit that only changes the first one.
    const times = [time, ...(s.times ?? []).slice(1)];
    return kind === 'WEEKLY' ? { type: kind, times, daysOfWeek: days } : { type: kind, times };
  }

  async function run(what: 'save' | 'delete') {
    setBusy(what);
    try {
      if (what === 'delete') await removeReminder(draft.id!);
      else await saveReminder({ ...draft, title: title.trim(), schedule: schedule(), smartSkip: skip, enabled: true });
      onClose();
      toast({ message: what === 'delete' ? 'Reminder deleted' : 'Reminder set', kind: 'success' });
      if (what === 'save') void enableNotifications();
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(null);
    }
  }

  const kinds: [Kind, string][] = draft.goalId ? KINDS : [['ONCE', 'Once'], ...KINDS];
  return (
    <>
      <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
        <Input label="What should I say?" value={title} onChangeText={setTitle} placeholder="Soak the rajma" maxLength={60} />
        <View style={styles.chips}>
          {kinds.map(([k, label]) => (
            <Chip key={k} label={label} selected={k === kind} onPress={() => setKind(k)} />
          ))}
        </View>

        {kind === 'WEEKLY' && (
          <View style={styles.chips}>
            {DAY_NAMES.map((name, i) => {
              const on = days.includes(i + 1);
              return (
                <Chip
                  key={name}
                  label={name}
                  selected={on}
                  onPress={() => setDays(on ? days.filter((d) => d !== i + 1) : [...days, i + 1])}
                />
              );
            })}
          </View>
        )}
        {kind === 'ONCE' && (
          <View style={styles.chips}>
            <Chip label="Today" selected={!tomorrow} onPress={() => setTomorrow(false)} />
            <Chip label="Tomorrow" selected={tomorrow} onPress={() => setTomorrow(true)} />
          </View>
        )}
        {kind === 'INTERVAL' ? (
          <>
            <View style={styles.chips}>
              {[60, 120, 180].map((m) => (
                <Chip key={m} label={m === 60 ? 'Every hour' : `Every ${m / 60} hours`} selected={m === every} onPress={() => setEvery(m)} />
              ))}
            </View>
            <TimeStepper label="From" value={from} step={30} onChange={setFrom} />
            <TimeStepper label="Until" value={to} step={30} onChange={setTo} />
            <Text variant="caption" color="muted">
              I keep quiet from 10 pm to 7 am.
            </Text>
          </>
        ) : (
          <>
            <View style={styles.chips}>
              {COMMON.map((t) => (
                <Chip key={t} label={clock(t)} selected={t === time} onPress={() => setTime(t)} />
              ))}
            </View>
            <TimeStepper label="Time" value={time} onChange={setTime} />
          </>
        )}

        {!!draft.goalId && (
          <View style={styles.line}>
            <Text style={{ flex: 1 }}>Skip it when I’ve already met the goal</Text>
            <Switch
              accessibilityLabel="Skip it when I've already met the goal"
              value={skip}
              onValueChange={setSkip}
              trackColor={{ true: colors.maroon, false: colors.line }}
              thumbColor={colors.white}
            />
          </View>
        )}
      </ScrollView>
      <Button
        title={draft.id ? 'Save changes' : 'Set reminder'}
        fullWidth
        disabled={!title.trim() || (kind === 'WEEKLY' && !days.length) || !!busy}
        loading={busy === 'save'}
        onPress={() => run('save')}
      />
      {draft.id && (
        <Button title="Delete reminder" variant="ghost" fullWidth disabled={!!busy} loading={busy === 'delete'} onPress={() => run('delete')} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
});
