import { getCurrentUser } from 'aws-amplify/auth';
import { useSyncExternalStore } from 'react';

import { onAccountChange, sameAccount } from './account';
import { db, type Schema } from './data';
import { deviceTimezone } from './profile';

/**
 * F8 reminders. The cloud keeps the clock: saving one creates schedules in EventBridge Scheduler, which call the
 * dispatcher when due (services/reminders). Changes go through saveReminder / removeReminder, never the model directly.
 */

export type ScheduleSpec = Omit<Schema['ScheduleSpec']['type'], 'times' | 'daysOfWeek'> & { times?: string[] | null; daysOfWeek?: number[] | null };
export type Reminder = Omit<Schema['Reminder']['type'], 'schedule'> & { schedule: ScheduleSpec };
export type ReminderDraft = {
  id?: string;
  goalId?: string | null;
  title: string;
  body?: string | null;
  schedule: ScheduleSpec;
  smartSkip?: boolean | null;
  enabled?: boolean | null;
  deepLink?: string | null;
};

// ───────────────────────── schedules in words ─────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const toTime = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** "18:00" → "6:00 pm". */
export function clock(t: string) {
  const m = toMinutes(t);
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${pad(m % 60)} ${h < 12 ? 'am' : 'pm'}`;
}

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "Every day at 6:00 pm", "Every 2 hours, 9:00 am to 9:00 pm", "Mon, Wed at 7:30 am". */
export function scheduleText(s: ScheduleSpec) {
  const times = (s.times ?? []).map(clock).join(', ');
  if (s.type === 'INTERVAL') {
    const h = (s.intervalMinutes ?? 60) / 60;
    const every = h === 1 ? 'hour' : h < 1 ? `${s.intervalMinutes} minutes` : `${h} hours`;
    return `Every ${every}, ${clock(s.windowStart ?? '09:00')} to ${clock(s.windowEnd ?? '21:00')}`;
  }
  if (s.type === 'ONCE') {
    if (!s.at) return 'Once';
    const d = new Date(s.at);
    return `${d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} at ${clock(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
  }
  const days = [...(s.daysOfWeek ?? [])].sort();
  if (s.type === 'WEEKLY' && days.length < 7) {
    const key = days.join('');
    const name = key === '12345' ? 'Weekdays' : key === '67' ? 'Weekends' : days.map((d) => DAY_NAMES[d - 1]).join(', ');
    return `${name} at ${times}`;
  }
  return `Every day at ${times}`;
}

/** The same in two parts, for a list: "6:00 pm" and "Every day"; "Every 2 hours" and "9:00 am to 9:00 pm". */
export function reminderTime(s: ScheduleSpec): { time: string; days: string | null } {
  if (s.type === 'ONCE') {
    const d = s.at ? new Date(s.at) : null;
    return { time: d ? clock(toTime(d.getHours() * 60 + d.getMinutes())) : 'Once', days: null };
  }
  const text = scheduleText(s);
  const [a, b] = s.type === 'INTERVAL' ? text.split(/, (.*)/) : text.split(/ at (.*)/);
  return s.type === 'INTERVAL' ? { time: a, days: b ?? null } : { time: b ?? text, days: a };
}

/** A one-time reminder that has gone off (or whose time passed while it was off). */
export const isOver = (r: Pick<Reminder, 'schedule'>, now = Date.now()) =>
  r.schedule.type === 'ONCE' && (!r.schedule.at || Date.parse(r.schedule.at) <= now);

/** What Supermom offers when a goal is created. Accepted with one tap, or changed first. */
export function suggestedReminder(goal: { id: string; title: string; templateId?: string | null }): ReminderDraft {
  const daily = (title: string, time: string, ask?: string): ReminderDraft => ({
    goalId: goal.id,
    title,
    schedule: { type: 'DAILY', times: [time] },
    smartSkip: true,
    deepLink: ask ? `/chat/new?q=${encodeURIComponent(ask)}` : null,
  });
  switch (goal.templateId) {
    case 'water':
      return {
        ...daily('Water break 💧', '09:00'),
        schedule: { type: 'INTERVAL', intervalMinutes: 120, windowStart: '09:00', windowEnd: '21:00' },
      };
    case 'fruit':
      return daily('Fruit time 🍊', '18:00');
    case 'veggies':
      return daily('Sabzi or salad with lunch? 🥕', '12:30');
    case 'protein':
      return daily('Short on protein? 💪', '19:00', 'Suggest a protein-rich dinner');
    case 'calories':
      return daily('Dinner check 🍽️', '19:00', 'Suggest a light dinner');
    case 'iron':
      return daily('Some greens or dal today? 🌿', '12:30', 'Suggest an iron-rich meal');
    default:
      return daily(goal.title, '19:00');
  }
}

// ───────────────────────── store ─────────────────────────

type State = { ownerId: string | null; items: Reminder[]; status: 'idle' | 'loading' | 'ready' | 'error'; error: string | null };
const empty: State = { ownerId: null, items: [], status: 'idle', error: null };
let state = empty;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const useReminders = () => useSyncExternalStore(subscribe, () => state);

const errText = (errors: readonly { message: string }[] | undefined, fallback: string) =>
  errors?.length ? errors.map((e) => e.message).join('; ') : fallback;

async function fetchMine(ownerId: string) {
  const res = await db().models.Reminder.remindersByOwner({ ownerId }, { limit: 100 });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't load your reminders."));
  return (res.data as Reminder[]).filter(Boolean).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

let loading: Promise<void> | null = null;

export function loadReminders() {
  if (loading) return loading;
  const same = sameAccount();
  const run = (async () => {
    try {
      const { userId } = await getCurrentUser();
      if (!same()) return; // signed out, or someone else is in now
      if (state.ownerId !== userId) state = { ...empty, ownerId: userId };
      if (state.status !== 'ready') set({ status: 'loading', error: null });
      const items = await fetchMine(userId);
      if (!same()) return;
      set({ items, status: 'ready', error: null });
      void followTimezone();
    } catch (e) {
      if (same()) set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (same()) loading = null;
    }
  })();
  loading = run;
  return run;
}

onAccountChange(() => {
  loading = null;
  set(empty);
});

/** Travelled? "6 pm" should mean 6 pm here, so active reminders move to this phone's time zone. */
async function followTimezone() {
  const tz = deviceTimezone();
  const same = sameAccount();
  for (const r of state.items) {
    if (!same()) return;
    if (r.timezone === tz || !r.enabled || r.schedule.type === 'ONCE') continue;
    await saveReminder(r).catch(() => undefined); // tried again on the next load
  }
}

export async function saveReminder(d: ReminderDraft) {
  const s = d.schedule;
  const same = sameAccount();
  const res = await db().mutations.saveReminder({
    id: d.id,
    goalId: d.goalId,
    title: d.title,
    body: d.body,
    schedule: {
      type: s.type,
      times: s.times,
      daysOfWeek: s.daysOfWeek,
      intervalMinutes: s.intervalMinutes,
      windowStart: s.windowStart,
      windowEnd: s.windowEnd,
      at: s.at,
    },
    timezone: deviceTimezone(),
    smartSkip: d.smartSkip ?? true,
    enabled: d.enabled ?? true,
    deepLink: d.deepLink,
  });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't save the reminder."));
  const saved = res.data as Reminder;
  if (!same()) return saved;
  const known = state.items.some((r) => r.id === saved.id);
  set({ items: known ? state.items.map((r) => (r.id === saved.id ? saved : r)) : [...state.items, saved] });
  return saved;
}

export async function removeReminder(id: string) {
  const res = await db().mutations.removeReminder({ id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't delete the reminder."));
  set({ items: state.items.filter((r) => r.id !== id) });
}

/** Sends it once more in `minutes`. */
export async function snoozeReminder(id: string, minutes: number) {
  const res = await db().mutations.snoozeReminder({ id, minutes });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't snooze that."));
}

/** Before a goal (or, with no id, the account) is deleted: its reminders stop. */
export async function removeRemindersOf(goalId?: string) {
  const { userId } = await getCurrentUser();
  for (const r of await fetchMine(userId)) if (!goalId || r.goalId === goalId) await removeReminder(r.id);
}
