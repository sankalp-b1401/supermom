import { amountOf, num, PERIOD_NOW, type GoalWithProgress } from './goals';
import { localDate } from './goal-progress';
import { clock, toMinutes, toTime, type Reminder } from './reminders';

/**
 * Home's "Your goals": what to say about today and which goals to offer next. Pure functions over the goals and
 * reminders the Goals page uses; nothing is stored here.
 *
 * A daily limit ("at most 1,900 kcal") is only kept once the day is over, so it isn't counted among the goals to meet
 * today: with it, the count could never be full. Weekly and monthly goals aren't counted either.
 */

export type GoalAction =
  | { type: 'meal'; label: string } // followed from the meals: never counted by hand
  | { type: 'done'; label: string; amount: number }
  | { type: 'add'; label: string; amount: number };
export type GoalLine = { item: GoalWithProgress; note: string; action: GoalAction };
export type HomeGoals =
  | { kind: 'none' }
  | { kind: 'done'; note: string }
  /** `progress` is null when a bar would say nothing (one goal that is either done or not). */
  | { kind: 'today'; title: string; note: string; progress: number | null; over: boolean; next: GoalLine[] }
  /** Nothing for today, but weekly or monthly goals. */
  | { kind: 'longer'; title: string; note: string; progress: number | null; entry: { title: string; note: string } };

// ───────────────────────── what to offer ─────────────────────────

/** Units counted more than one at a time. */
const STEP: Record<string, number> = { ml: 250, minutes: 5, minute: 5, mins: 5, min: 5, steps: 1000 };

const isOnce = ({ goal }: GoalWithProgress) => goal.kind === 'HABIT' && goal.target <= 1;

export function actionFor({ goal, progress }: GoalWithProgress): GoalAction {
  if (goal.kind !== 'HABIT') return { type: 'meal', label: 'Log meal' };
  if (goal.target <= 1) return { type: 'done', label: 'Done', amount: 1 };
  const unit = goal.unit?.trim();
  const step = STEP[unit?.toLowerCase() ?? ''] ?? 1;
  const amount = step === 1 ? 1 : Math.min(step, Math.max(1, Math.ceil(progress.remaining)));
  const label = amountOf(amount, unit);
  const plain = !unit || /^times?$/i.test(unit) || label.length > 11;
  return { type: 'add', label: plain ? `Log ${num(amount)}` : label, amount };
}

/** When a reminder goes off today, in minutes since midnight. */
function slotsToday({ schedule: s }: Reminder, now: Date): number[] {
  const weekday = now.getDay() || 7;
  switch (s.type) {
    case 'ONCE': {
      const at = s.at ? new Date(s.at) : null;
      return at && localDate(at) === localDate(now) ? [at.getHours() * 60 + at.getMinutes()] : [];
    }
    case 'INTERVAL': {
      const out: number[] = [];
      const end = toMinutes(s.windowEnd ?? '21:00');
      for (let m = toMinutes(s.windowStart ?? '09:00'); m <= end; m += Math.max(15, s.intervalMinutes ?? 60)) out.push(m);
      return out;
    }
    case 'WEEKLY':
      if (!s.daysOfWeek?.includes(weekday)) return [];
  }
  return (s.times ?? []).map(toMinutes);
}

type Due = { at: number; overdue: boolean };

/** The reminder that matters now: the last one that went off with nothing counted since, or else the next one today. */
function dueToday({ goal, lastAt }: GoalWithProgress, reminders: Reminder[], now: Date): Due | null {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const slots = reminders
    .filter((r) => r.goalId === goal.id && r.enabled !== false)
    .flatMap((r) => slotsToday(r, now))
    .sort((a, b) => a - b);
  const last = slots.filter((m) => m <= minutes).at(-1);
  const counted = lastAt ? new Date(lastAt) : null;
  const since = counted && localDate(counted) === localDate(now) ? counted.getHours() * 60 + counted.getMinutes() : -1;
  if (last != null && since < last) return { at: last, overdue: true };
  const next = slots.find((m) => m > minutes);
  return next == null ? null : { at: next, overdue: false };
}

/** Overdue reminders first, then the soonest to come, then the user's own order. */
function inOrder(items: GoalWithProgress[], due: Map<string, Due | null>) {
  const rank = (i: GoalWithProgress) => {
    const d = due.get(i.goal.id);
    return d ? (d.overdue ? 0 : 10_000) + d.at : 20_000;
  };
  return items
    .map((item, n) => ({ item, n, r: rank(item) }))
    .sort((a, b) => a.r - b.r || a.n - b.n)
    .map((x) => x.item);
}

/**
 * Up to two goals to show. `pinned` are the ones on screen when something was last tapped: they keep their places, so
 * a row never moves from under a finger, and one that is finished gives its place to the next.
 */
function pickTwo(waiting: GoalWithProgress[], pinned: string[]) {
  const byId = new Map(waiting.map((i) => [i.goal.id, i]));
  const spare = waiting.filter((i) => !pinned.includes(i.goal.id));
  const kept = pinned.map((id) => byId.get(id) ?? spare.shift());
  return [...kept, ...spare].filter((i) => !!i).slice(0, 2);
}

// ───────────────────────── the whole section ─────────────────────────

const met = (i: GoalWithProgress) => i.progress.status === 'ACHIEVED';
const over = (i: GoalWithProgress) => i.progress.status === 'OVER';
const isLimit = (i: GoalWithProgress) => i.goal.comparator === 'AT_MOST';
const period = (i: GoalWithProgress) => i.goal.period ?? 'DAILY';
const ofTarget = ({ progress: p }: GoalWithProgress) => `${num(p.current)} of ${num(p.target)}`;

/** One goal on its own: its own numbers, not "0 of 1 goals". */
function one(i: GoalWithProgress) {
  const now = PERIOD_NOW[period(i)];
  if (isOnce(i)) return { title: met(i) ? 'All done' : 'One to go', note: met(i) ? `${i.goal.title}, ${now}` : `for ${now}`, progress: null };
  return { title: ofTarget(i), note: `${i.goal.unit?.trim() || 'done'} ${now}`, progress: i.progress.current / i.progress.target };
}

export function homeGoals(
  items: GoalWithProgress[],
  reminders: Reminder[],
  now: Date,
  /** Ids on screen when something was last tapped, and the one being ticked off right now: it keeps its row a moment. */
  { pinned = [], finishing }: { pinned?: string[]; finishing?: string | null } = {},
): HomeGoals {
  if (!items.length) return { kind: 'none' };
  const today = localDate(now);
  const live = items.filter(
    ({ goal }) => goal.active !== false && (!goal.startDate || goal.startDate <= today) && (!goal.endDate || goal.endDate >= today),
  );
  const daily = live.filter((i) => period(i) === 'DAILY');
  if (!daily.length) return longer(live);

  const goals = daily.filter((i) => !isLimit(i));
  const limits = daily.filter(isLimit);
  const counted = goals.length ? goals : limits;
  const single = counted.length === 1 ? counted[0] : null;
  const done = goals.filter(met).length;
  if (goals.length && done === goals.length && !finishing && !limits.some(over)) {
    const note = !single ? `${done} of ${goals.length} daily goals met` : isOnce(single) ? single.goal.title : `${ofTarget(single)} ${single.goal.unit ?? ''}`.trim();
    return { kind: 'done', note };
  }

  // Going over a range can't be put right by counting more, so it isn't offered.
  const waiting = counted.filter((i) => i.goal.id === finishing || (!met(i) && (!!single || !over(i))));
  const due = new Map(waiting.map((i) => [i.goal.id, dueToday(i, reminders, now)]));
  const next = pickTwo(inOrder(waiting, due), pinned).map((item) => {
    const d = due.get(item.goal.id);
    const { goal } = item;
    const note = isOnce(item)
      ? d
        ? `${clock(toTime(d.at))} reminder`
        : 'Once today'
      : single
        ? `Daily ${isLimit(item) ? 'limit' : 'target'} · ${amountOf(goal.target, goal.unit)}`
        : `${ofTarget(item)}${goal.unit ? ` ${goal.unit}` : ''}`;
    return { item, note, action: actionFor(item) };
  });
  if (single) return { kind: 'today', ...one(single), over: over(single), next };
  const good = goals.length ? done : limits.filter((i) => !over(i)).length;
  return {
    kind: 'today',
    title: `${good} of ${counted.length}`,
    note: goals.length ? 'goals met today' : 'limits kept so far',
    progress: good / counted.length,
    over: false,
    next,
  };
}

function longer(live: GoalWithProgress[]): HomeGoals {
  if (!live.length) return { kind: 'longer', title: 'Free today', note: 'No goals for today', progress: null, entry: { title: 'All goals', note: 'See or add a goal' } };
  const periods = new Set(live.map(period));
  const name = periods.size > 1 ? 'weekly and monthly' : periods.has('WEEKLY') ? 'weekly' : 'monthly';
  const Name = name[0].toUpperCase() + name.slice(1);
  if (live.length === 1) return { kind: 'longer', ...one(live[0]), entry: { title: live[0].goal.title, note: `${Name} goal` } };
  const good = live.filter((i) => (isLimit(i) ? !over(i) : met(i))).length;
  const left = live.length - good;
  return {
    kind: 'longer',
    title: `${good} of ${live.length}`,
    note: periods.size > 1 ? 'longer goals on target' : `goals met ${PERIOD_NOW[[...periods][0]]}`,
    progress: good / live.length,
    entry: { title: `${Name} goals`, note: left ? `${left} still to go` : 'All on target' },
  };
}
