import { getCurrentUser } from 'aws-amplify/auth';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import nutrientSpec from '../../services/shared/nutrients.json';

import { onAccountChange, sameAccount } from './account';
import { db, type Schema } from './data';
import { evaluateGoal, historyStart, localDate, type DayValues, type GoalProgress, type GoalRule } from './goal-progress';
import { dayNutrients, nutrientsOf, useLoadedDays, type Nutrients } from './meals';
import { removeRemindersOf } from './reminders';

/**
 * F7 goals: templates, the user's goals with their check-ins and daily nutrition, and live progress.
 * The rules for progress and streaks are in goal-progress.ts (shared with the backend).
 */

export type Goal = Schema['Goal']['type'];
export type GoalInput = Omit<Schema['Goal']['createType'], 'id' | 'ownerId'>;
export type CheckIn = Schema['HabitCheckIn']['type'];
export type CheckInSource = NonNullable<CheckIn['source']>;

// ───────────────────────── nutrients and templates ─────────────────────────

/** Every nutrient a goal can follow, with its unit ("iron_mg" → Iron, mg). */
export const NUTRIENTS = [...nutrientSpec.macros, ...nutrientSpec.micros].map((n) => ({
  ...n,
  label: n.key === 'calories' ? 'Calories' : n.key === 'fatG' ? 'Fat' : n.key === 'carbsG' ? 'Carbs' : n.label,
}));
export const nutrient = (key: string | null | undefined) => NUTRIENTS.find((n) => n.key === key);
const MICROS = new Set(nutrientSpec.micros.map((n) => n.key));
export const isMicro = (key: string | null | undefined) => !!key && MICROS.has(key);

export type GoalTemplate = Omit<GoalInput, 'active' | 'startDate'> & {
  templateId: string;
  why: string;
  /** Matters more in the cold: shown first, under its own heading, in winter (F10). */
  winter?: boolean;
};

/** Fixed starting targets for an adult; every one can be changed before saving. */
export const TEMPLATES: GoalTemplate[] = [
  { templateId: 'protein', title: 'Protein', kind: 'NUTRIENT', nutrientKey: 'proteinG', target: 60, unit: 'g', comparator: 'AT_LEAST', period: 'DAILY', why: 'Keeps you full and your muscles repaired. Dal, curd, paneer and eggs add up.' },
  { templateId: 'calories', title: 'Calories', kind: 'NUTRIENT', nutrientKey: 'calories', target: 1900, unit: 'kcal', comparator: 'AT_MOST', period: 'DAILY', why: 'A gentle ceiling for the day, not a race to the bottom.' },
  { templateId: 'water', winter: true, title: 'Water', kind: 'HABIT', habitLabel: 'glasses of water', target: 8, unit: 'glasses', comparator: 'AT_LEAST', period: 'DAILY', why: 'It’s easy to forget in cold weather, when you don’t feel thirsty.' },
  { templateId: 'fruit', title: 'Fruit', kind: 'HABIT', habitLabel: 'fruits', target: 2, unit: 'fruits', comparator: 'AT_LEAST', period: 'DAILY', why: 'Fibre and vitamins, and a kinder answer to the 6 PM snack craving.' },
  { templateId: 'veggies', title: 'Veggies', kind: 'HABIT', habitLabel: 'katori of sabzi or salad', target: 3, unit: 'katori', comparator: 'AT_LEAST', period: 'DAILY', why: 'Three katori a day covers most of the vitamins you need.' },
  { templateId: 'vitamin_c', winter: true, title: 'Vitamin C', kind: 'NUTRIENT', nutrientKey: 'vitC_mg', target: 80, unit: 'mg', comparator: 'AT_LEAST', period: 'DAILY', why: 'Helps you take in iron from dal and greens. Amla, guava and oranges are in season.' },
  { templateId: 'vitamin_d', winter: true, title: 'Vitamin D', kind: 'NUTRIENT', nutrientKey: 'vitD_mcg', target: 15, unit: 'mcg', comparator: 'AT_LEAST', period: 'DAILY', why: 'Less winter sun, so food sources matter more: eggs, fish and fortified milk.' },
  { templateId: 'iron', title: 'Iron', kind: 'NUTRIENT', nutrientKey: 'iron_mg', target: 120, unit: 'mg', comparator: 'AT_LEAST', period: 'WEEKLY', why: 'Counted over a week, because one good palak day carries the others.' },
];

export const PERIOD_LABEL = { DAILY: 'a day', WEEKLY: 'a week', MONTHLY: 'a month' } as const;
export const PERIOD_NOW = { DAILY: 'today', WEEKLY: 'this week', MONTHLY: 'this month' } as const;

/** "1,900", "62.5", "8". */
export const num = (n: number) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-IN');

/** "At least 60 g a day", "At most 1,900 kcal a day", "1,600–2,000 kcal a day". */
export function goalRuleText(g: Pick<GoalInput, 'comparator' | 'target' | 'targetMax' | 'unit' | 'period'>) {
  const unit = g.unit ? ` ${g.unit}` : '';
  const per = PERIOD_LABEL[g.period ?? 'DAILY'];
  if (g.comparator === 'RANGE') return `${num(g.target)}–${num(g.targetMax ?? g.target)}${unit} ${per}`;
  return `${g.comparator === 'AT_MOST' ? 'At most' : 'At least'} ${num(g.target)}${unit} ${per}`;
}

/** "1 glass", "8 glasses", "60 g", "5". */
export const amountOf = (n: number, unit: string | null | undefined) =>
  `${num(n)}${unit ? ` ${n === 1 ? unit.replace(/(ss)es$|s$/, '$1') : unit}` : ''}`;

/** One kind line about where the goal stands. Over a limit is amber and calm, never an alarm. */
export function progressText(g: Pick<Goal, 'comparator' | 'targetMax' | 'unit' | 'period'>, p: GoalProgress) {
  const now = PERIOD_NOW[g.period ?? 'DAILY'];
  if (p.status === 'OVER') return `${amountOf(p.current - (g.comparator === 'RANGE' ? (g.targetMax ?? p.target) : p.target), g.unit)} over ${now}`;
  if (p.status === 'ACHIEVED') return `Done ${now}`;
  if (g.comparator === 'AT_MOST') return `${amountOf(p.remaining, g.unit)} left ${now}`;
  return `${amountOf(p.remaining, g.unit)} to go${p.status === 'ON_TRACK' && p.current > 0 ? ', on track' : ''}`;
}

// ───────────────────────── store ─────────────────────────

type State = {
  ownerId: string | null;
  goals: Goal[];
  checkIns: Record<string, CheckIn[]>; // by goal id
  daily: Record<string, Nutrients>; // DailyNutrition by date
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
};
const empty: State = { ownerId: null, goals: [], checkIns: {}, daily: {}, status: 'idle', error: null };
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

const errText = (errors: readonly { message: string }[] | undefined, fallback: string) =>
  errors?.length ? errors.map((e) => e.message).join('; ') : fallback;

type Page<T> = { data: T[]; nextToken?: string | null; errors?: readonly { message: string }[] };
async function allPages<T>(fetch: (nextToken?: string) => Promise<Page<T>>, fallback: string) {
  const out: T[] = [];
  let token: string | null | undefined;
  do {
    const res = await fetch(token ?? undefined);
    if (res.errors?.length) throw new Error(errText(res.errors, fallback));
    out.push(...res.data.filter(Boolean));
    token = res.nextToken;
  } while (token);
  return out;
}

const loadCheckIns = (goal: Goal) =>
  allPages<CheckIn>(
    (nextToken) =>
      db().models.HabitCheckIn.checkInsByGoalDate(
        { goalId: goal.id, date: { ge: historyStart(goal.period ?? 'DAILY', localDate()) } },
        { limit: 500, nextToken },
      ),
    "Couldn't load your check-ins.",
  );

async function loadDaily(ownerId: string, goals: Goal[]) {
  const today = localDate();
  const from = goals
    .filter((g) => g.kind === 'NUTRIENT')
    .map((g) => historyStart(g.period ?? 'DAILY', today))
    .sort()[0];
  if (!from) return {};
  const rows = await allPages<Schema['DailyNutrition']['type']>(
    (nextToken) =>
      db().models.DailyNutrition.dailyNutritionByOwnerDate({ ownerId, date: { ge: from } }, { limit: 500, nextToken }),
    "Couldn't load your nutrition history.",
  );
  // A day whose meals were all deleted stays as a row with mealCount 0: the same as nothing logged.
  return Object.fromEntries(rows.filter((r) => r.mealCount).map((r) => [r.date, nutrientsOf(r.totals)]));
}

let loading: Promise<void> | null = null;

/** Loads (or refreshes) goals with everything their progress needs. Runs once at a time. */
export function loadGoals() {
  if (loading) return loading;
  const same = sameAccount();
  const run = (async () => {
    try {
      const { userId } = await getCurrentUser();
      if (!same()) return; // signed out, or someone else is in now
      if (state.ownerId !== userId) state = { ...empty, ownerId: userId };
      if (state.status !== 'ready') set({ status: 'loading', error: null });
      const goals = await allPages<Goal>(
        (nextToken) => db().models.Goal.goalsByOwner({ ownerId: userId }, { limit: 100, nextToken }),
        "Couldn't load your goals.",
      );
      goals.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
      const habits = goals.filter((g) => g.kind === 'HABIT');
      const [daily, ...checks] = await Promise.all([loadDaily(userId, goals), ...habits.map(loadCheckIns)]);
      if (!same()) return;
      set({
        goals,
        daily,
        checkIns: Object.fromEntries(habits.map((g, i) => [g.id, checks[i]])),
        status: 'ready',
        error: null,
      });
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

/** The time now, refreshed each minute and when the app comes back, so progress follows the clock and midnight. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60_000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && tick());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  return now;
}

/** Today's local date, changing at midnight. */
export const useToday = () => localDate(useNow());

/** Goal → the evaluator's rule. */
const ruleOf = (g: Goal): GoalRule => ({
  comparator: g.comparator ?? 'AT_LEAST',
  period: g.period ?? 'DAILY',
  target: g.target,
  targetMax: g.targetMax,
  startDate: g.startDate,
});

export type GoalWithProgress = {
  goal: Goal;
  progress: GoalProgress;
  values: DayValues;
  /** When a habit was last counted. */
  lastAt?: string;
};

/** Goals with live progress. Days whose meals are loaded on this phone win over the backend's daily totals. */
export function useGoals() {
  const s = useSyncExternalStore(subscribe, () => state);
  const days = useLoadedDays();
  const now = useNow();
  const items = useMemo<GoalWithProgress[]>(() => {
    const today = localDate(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const daily: Record<string, Nutrients | undefined> = { ...s.daily };
    for (const [date, day] of Object.entries(days)) if (day.status === 'ready') daily[date] = dayNutrients(day.logs);
    return s.goals.map((goal) => {
      const values: DayValues = {};
      let lastAt: string | undefined;
      if (goal.kind === 'HABIT') {
        for (const c of s.checkIns[goal.id] ?? []) {
          values[c.date] = (values[c.date] ?? 0) + c.amount;
          if (c.at && (!lastAt || c.at > lastAt)) lastAt = c.at;
        }
      } else {
        for (const [date, n] of Object.entries(daily)) if (n) values[date] = n[goal.nutrientKey ?? ''] ?? 0;
      }
      return { goal, values, lastAt, progress: evaluateGoal(ruleOf(goal), values, today, minutes) };
    });
  }, [s.goals, s.checkIns, s.daily, days, now]);
  return { items, status: s.status, error: s.error };
}

export async function saveGoal(input: GoalInput, id?: string) {
  const same = sameAccount();
  const res = id ? await db().models.Goal.update({ id, ...input }) : await db().models.Goal.create(input);
  if (!res.data) throw new Error(errText(res.errors, "Couldn't save the goal."));
  const goal = res.data;
  if (!same()) return goal;
  set({ goals: id ? state.goals.map((g) => (g.id === id ? goal : g)) : [...state.goals, goal] });
  // A new period or nutrient may need more history than was loaded.
  void loadGoals();
  return goal;
}

/** Deletes the goal, its reminders and its check-ins. Its meals and daily nutrition stay. */
export async function deleteGoal(id: string) {
  const checks = await allPages<CheckIn>(
    (nextToken) => db().models.HabitCheckIn.checkInsByGoalDate({ goalId: id }, { limit: 500, nextToken }),
    "Couldn't delete the goal.",
  );
  await removeRemindersOf(id);
  const res = await db().models.Goal.delete({ id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't delete the goal."));
  set({ goals: state.goals.filter((g) => g.id !== id) });
  for (let i = 0; i < checks.length; i += 20) {
    await Promise.all(checks.slice(i, i + 20).map((c) => db().models.HabitCheckIn.delete({ id: c.id })));
  }
}

/** Changes a habit's check-ins here. (After a switch of account this only leaves an entry no goal uses.) */
const setChecks = (goalId: string, change: (list: CheckIn[]) => CheckIn[]) =>
  set({ checkIns: { ...state.checkIns, [goalId]: change(state.checkIns[goalId] ?? []) } });

let temp = 0;

/** Counts one (or `amount`) for a habit today. It shows at once; if saving fails it is taken back. */
export async function checkIn(goalId: string, amount = 1, source: CheckInSource = 'APP') {
  const fields = { goalId, amount, source, date: localDate(), at: new Date().toISOString() };
  const id = `temp-${++temp}`;
  setChecks(goalId, (l) => [...l, { ...fields, id } as CheckIn]);
  const res = await db()
    .models.HabitCheckIn.create(fields)
    .catch((e) => ({ data: null, errors: [{ message: e instanceof Error ? e.message : String(e) }] }));
  if (!res.data) {
    setChecks(goalId, (l) => l.filter((c) => c.id !== id));
    throw new Error(errText(res.errors, "Couldn't save your check-in."));
  }
  const saved = res.data;
  setChecks(goalId, (l) => l.map((c) => (c.id === id ? saved : c)));
}

/** Takes back the latest check-in of today. */
export async function undoCheckIn(goalId: string) {
  const today = localDate();
  const last = (state.checkIns[goalId] ?? []).filter((c) => c.date === today && !c.id.startsWith('temp-')).at(-1);
  if (!last) return;
  setChecks(goalId, (l) => l.filter((c) => c.id !== last.id));
  const res = await db().models.HabitCheckIn.delete({ id: last.id });
  if (res.errors?.length) {
    setChecks(goalId, (l) => [...l, last]);
    throw new Error(errText(res.errors, "Couldn't undo that."));
  }
}
