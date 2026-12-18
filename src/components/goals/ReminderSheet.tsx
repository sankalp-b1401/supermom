import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Chip, Chips, Input, Sheet, Stepper, Text, toast, Toggle } from '@/components/ui';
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
import { colors, radii } from '@/theme/tokens';

type Kind = ScheduleSpec['type'];
const KINDS: [Kind, string][] = [
  ['DAILY', 'Every day'],
  ['WEEKLY', 'Some days'],
  ['INTERVAL', 'Through the day'],
];
const COMMON = ['08:00', '13:00', '18:00', '20:00'];
const DAY = 24 * 60;

/** "8 am", "6 pm". */
const short = (t: string) => clock(t).replace(':00', '');
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** The time with − and + (15 minutes at a time, or `step`). */
function TimeStepper({ label, value, step = 15, onChange }: { label: string; value: string; step?: number; onChange: (t: string) => void }) {
  const move = (by: number) => onChange(toTime((toMinutes(value) + by + DAY) % DAY));
  return (
    <View style={styles.time}>
      <Text variant="sheet" style={{ flex: 1 }}>
        {label}
      </Text>
      <Stepper big label={label.toLowerCase()} value={clock(value)} onMinus={() => move(-step)} onPlus={() => move(step)} />
    </View>
  );
}

/** Create or edit a reminder. `draft` null = closed. A reminder with no goal can also be for one time only. */
export function ReminderSheet({ draft, onClose }: { draft: ReminderDraft | null; onClose: () => void }) {
  return (
    <Sheet visible={!!draft} onClose={onClose} title={draft?.id ? 'Edit reminder' : 'Set a reminder'}>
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
  // The day of a one-time reminder. A new one starts at the next time that is still to come.
  const [opened] = useState(() => new Date());
  const today = dayStart(opened);
  const tomorrow = dayStart(new Date(opened.getFullYear(), opened.getMonth(), opened.getDate() + 1));
  const later = once && once > opened && dayStart(once) > tomorrow ? dayStart(once) : null; // set for further ahead (the Ask chat)
  const [day, setDay] = useState(() => {
    if (later) return later;
    const passed = toMinutes(time) <= opened.getHours() * 60 + opened.getMinutes();
    return once && once > opened ? dayStart(once) : passed ? tomorrow : today;
  });
  const [skip, setSkip] = useState(draft.smartSkip !== false);
  const [past, setPast] = useState(false); // they asked for a time that has gone by
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);

  function schedule(): ScheduleSpec {
    if (kind === 'INTERVAL') return { type: kind, intervalMinutes: every, windowStart: from, windowEnd: to };
    if (kind === 'ONCE') {
      const at = new Date(day);
      at.setHours(0, toMinutes(time), 0, 0);
      return { type: kind, at: at.toISOString() };
    }
    // Extra times set elsewhere (the Ask chat) survive an edit that only changes the first one.
    const times = [time, ...(s.times ?? []).slice(1)];
    return kind === 'WEEKLY' ? { type: kind, times, daysOfWeek: days } : { type: kind, times };
  }

  async function run(what: 'save' | 'delete') {
    if (what === 'save' && kind === 'ONCE' && Date.parse(schedule().at!) <= Date.now()) return setPast(true);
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
      <Input label="Message" value={title} onChangeText={setTitle} placeholder="Soak the chana" maxLength={60} />
      {kind === 'INTERVAL' ? (
        <>
          <TimeStepper label="From" value={from} step={30} onChange={setFrom} />
          <TimeStepper label="Until" value={to} step={30} onChange={setTo} />
        </>
      ) : (
        <TimeStepper
          label="Time"
          value={time}
          onChange={(t) => {
            setTime(t);
            setPast(false);
          }}
        />
      )}
      <Group label="Repeat">
        {kinds.map(([k, label]) => (
          <Chip key={k} label={label} selected={k === kind} onPress={() => setKind(k)} />
        ))}
      </Group>
      {kind === 'WEEKLY' && (
        <Group label="Days">
          {DAY_NAMES.map((name, i) => {
            const on = days.includes(i + 1);
            return (
              <Chip
                key={name}
                multi
                label={name}
                selected={on}
                onPress={() => setDays(on ? days.filter((d) => d !== i + 1) : [...days, i + 1])}
              />
            );
          })}
        </Group>
      )}
      {kind === 'ONCE' && (
        <Group label="When">
          {[today, tomorrow, later].map(
            (d) =>
              d != null && (
                <Chip
                  key={d}
                  label={d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                  selected={d === day}
                  onPress={() => {
                    setDay(d);
                    setPast(false);
                  }}
                />
              ),
          )}
        </Group>
      )}
      {kind === 'INTERVAL' ? (
        <Group label="How often">
          {[60, 120, 180].map((m) => (
            <Chip key={m} label={m === 60 ? 'Every hour' : `Every ${m / 60} hours`} selected={m === every} onPress={() => setEvery(m)} />
          ))}
        </Group>
      ) : (
        <Group label="Presets">
          {COMMON.map((t) => (
            <Chip
              key={t}
              label={short(t)}
              selected={t === time}
              onPress={() => {
                setTime(t);
                setPast(false);
              }}
            />
          ))}
        </Group>
      )}
      {kind === 'INTERVAL' && (
        <Text variant="small" color="muted">
          Nothing is sent between 10 pm and 7 am.
        </Text>
      )}
      {!!draft.goalId && (
        <View style={styles.line}>
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            Skip when the goal is met
          </Text>
          <Toggle label="Skip when the goal is met" value={skip} onChange={setSkip} />
        </View>
      )}
      {past && (
        <Text variant="small" color="danger" accessibilityLiveRegion="polite">
          That time has passed. Choose a later one, or tomorrow.
        </Text>
      )}
      <Button
        title={draft.id ? 'Save changes' : 'Set reminder'}
        fullWidth
        disabled={!title.trim() || (kind === 'WEEKLY' && !days.length) || !!busy}
        loading={busy === 'save'}
        onPress={() => void run('save')}
      />
      {draft.id && (
        <Button title="Delete reminder" variant="danger" fullWidth disabled={!!busy} loading={busy === 'delete'} onPress={() => void run('delete')} />
      )}
    </>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Text variant="label">{label}</Text>
      <Chips>{children}</Chips>
    </View>
  );
}

const styles = StyleSheet.create({
  time: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: 15,
    borderRadius: radii.xl,
    backgroundColor: colors.cream,
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
