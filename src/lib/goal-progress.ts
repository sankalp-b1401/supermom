/**
 * F7 GoalEvaluator, app side: where a goal stands right now (plan §F7). Pure functions, no imports.
 *
 * The same rules run in the backend (services/goals/evaluate.py) for reminders and the agent.
 * services/goals/tests/cases.json holds the shared examples both versions must pass: change the rules in both, and there.
 *
 * `values` maps a local date (YYYY-MM-DD) to that day's amount. A missing date means nothing was logged that day,
 * which is different from 0.
 */

export type GoalRule = {
  comparator: 'AT_LEAST' | 'AT_MOST' | 'RANGE';
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  target: number;
  targetMax?: number | null;
  startDate?: string | null;
};
export type ProgressStatus = 'ACHIEVED' | 'ON_TRACK' | 'BEHIND' | 'OVER';
export type GoalProgress = {
  current: number;
  target: number;
  remaining: number;
  expectedByNow: number;
  status: ProgressStatus;
  streak: number;
  windowStart: string;
  windowEnd: string;
};
export type DayValues = Record<string, number | undefined>;

/** How many windows back a streak is followed. */
export const LOOKBACK = { DAILY: 60, WEEKLY: 26, MONTHLY: 12 } as const;
/** A day's target is spread over waking hours, so a morning never starts "behind". In minutes. */
const DAY_STARTS = 7 * 60;
const DAY_ENDS = 22 * 60;
const PACE = 0.8; // at least this share of what's expected by now counts as on track
const EPS = 1e-6;

const pad = (n: number) => String(n).padStart(2, '0');

/** A Date's local calendar day as YYYY-MM-DD. */
export function localDate(d: Date = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Calendar maths in UTC, where every day has 24 hours.
const toUtc = (day: string) => new Date(`${day}T00:00:00Z`);
const fromUtc = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number) {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
}

export function daysBetween(a: string, b: string) {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

/** First and last day of the period `day` is in. Weeks start on Monday. */
export function periodWindow(period: GoalRule['period'], day: string): [string, string] {
  if (period === 'WEEKLY') {
    const start = addDays(day, -((toUtc(day).getUTCDay() + 6) % 7));
    return [start, addDays(start, 6)];
  }
  if (period === 'MONTHLY') {
    const d = toUtc(day);
    return [`${day.slice(0, 7)}-01`, fromUtc(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))];
  }
  return [day, day];
}

/** The earliest day the evaluator looks at, for loading values. */
export function historyStart(period: GoalRule['period'], day: string) {
  let start = periodWindow(period, day)[0];
  for (let i = 0; i < LOOKBACK[period]; i++) start = periodWindow(period, addDays(start, -1))[0];
  return start;
}

/** Total over the window, or null if no day in it has anything. */
export function sumDays(values: DayValues, start: string, end: string): number | null {
  let total: number | null = null;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const v = values[d];
    if (v != null) total = (total ?? 0) + v;
  }
  return total;
}

/**
 * Was a finished window a success? An empty one never is, even for "at most" goals: not logging isn't eating less.
 */
export function windowMet(goal: GoalRule, amount: number | null) {
  if (amount == null) return false;
  if (goal.comparator === 'AT_MOST') return amount <= goal.target + EPS;
  if (amount < goal.target - EPS) return false;
  return goal.comparator !== 'RANGE' || amount <= (goal.targetMax || goal.target) + EPS;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `today` and `minutes` (since midnight) are the user's local time. */
export function evaluateGoal(goal: GoalRule, values: DayValues, today: string, minutes: number): GoalProgress {
  const [start, end] = periodWindow(goal.period, today);
  const current = sumDays(values, start, today) ?? 0;
  const awake = Math.min(1, Math.max(0, (minutes - DAY_STARTS) / (DAY_ENDS - DAY_STARTS)));
  const expected = (goal.target * (daysBetween(start, today) + awake)) / (daysBetween(start, end) + 1);

  const atMost = goal.comparator === 'AT_MOST';
  const ceiling = atMost ? goal.target : goal.comparator === 'RANGE' ? goal.targetMax || goal.target : null;
  let status: ProgressStatus;
  if (ceiling != null && current > ceiling + EPS) status = 'OVER';
  else if (!atMost && current >= goal.target - EPS) status = 'ACHIEVED';
  else if (atMost || current >= expected * PACE - EPS) status = 'ON_TRACK';
  else status = 'BEHIND';

  let streak = status === 'ACHIEVED' ? 1 : 0; // the current window counts only once achieved
  let w = start;
  for (let i = 0; i < LOOKBACK[goal.period]; i++) {
    const [ws, we] = periodWindow(goal.period, addDays(w, -1));
    if (we < (goal.startDate ?? '') || !windowMet(goal, sumDays(values, ws, we))) break;
    streak++;
    w = ws;
  }
  return {
    current: round2(current),
    target: goal.target,
    remaining: round2(Math.max(0, goal.target - current)),
    expectedByNow: round2(expected),
    status,
    streak,
    windowStart: start,
    windowEnd: end,
  };
}
