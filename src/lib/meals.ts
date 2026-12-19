import { getCurrentUser } from 'aws-amplify/auth';
import { remove } from 'aws-amplify/storage';
import { useEffect, useSyncExternalStore } from 'react';

import { onAccountChange, sameAccount } from './account';
import { db, type Schema } from './data';
import { addDays, localDate } from './goal-progress';
import { uploadForImport } from './imports';
import type { NutritionFacts, Recipe } from './recipes';

/**
 * F6 meal log: the user's logs by day (one copy shared by every screen), quick text, and the nutrition sums.
 *
 * Screens add a day's totals up from its logs, so the rings move the moment a meal is saved. The backend
 * (services/meals) keeps the same totals per day in DailyNutrition, which goals use for past days.
 */

export type MealLog = Schema['MealLog']['type'];
export type MealItem = Schema['MealItem']['type'];
export type MealType = NonNullable<MealLog['mealType']>;
export type LogSource = NonNullable<MealLog['source']>;

export const MEAL_TYPES: MealType[] = ['BREAKFAST', 'LUNCH', 'SNACK', 'DINNER'];
export const MEAL_LABEL: Record<MealType, string> = {
  BREAKFAST: 'Breakfast',
  LUNCH: 'Lunch',
  SNACK: 'Snack',
  DINNER: 'Dinner',
};
/** When each meal is usually eaten (hour), for meals logged later. */
const USUAL_HOUR: Record<MealType, number> = { BREAKFAST: 9, LUNCH: 13, SNACK: 17, DINNER: 20 };

// ───────────────────────── nutrition sums ─────────────────────────

export const MACROS = ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg'] as const;
type Macro = (typeof MACROS)[number];
/** Every nutrient in one flat record: macros and micros ("proteinG", "iron_mg"). Unknown ones are missing. */
export type Nutrients = Record<string, number | undefined>;
type Facts = Partial<NutritionFacts> | null | undefined;

/** Flattens stored facts. `micros` is AWSJSON: a JSON string (sometimes encoded twice) or an object. */
export function nutrientsOf(f: Facts): Nutrients {
  const out: Nutrients = {};
  if (!f) return out;
  for (const k of MACROS) if (typeof f[k] === 'number') out[k] = f[k] as number;
  let micros: unknown = f.micros;
  for (let i = 0; i < 3 && typeof micros === 'string'; i++) {
    try {
      micros = JSON.parse(micros);
    } catch {
      micros = null;
    }
  }
  if (micros && typeof micros === 'object') {
    for (const [k, v] of Object.entries(micros)) if (typeof v === 'number') out[k] = v;
  }
  return out;
}

export function addNutrients(list: Nutrients[]): Nutrients {
  const out: Nutrients = {};
  for (const n of list) for (const [k, v] of Object.entries(n)) if (v != null) out[k] = (out[k] ?? 0) + v;
  return out;
}

export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
  return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v == null ? v : v * factor]));
}

/** Back to the stored shape, rounded. */
function toFacts(n: Nutrients): NutritionFacts {
  const r = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
  const macros: Partial<Record<Macro, number>> = {};
  for (const k of MACROS) {
    const v = n[k];
    if (v != null) macros[k] = r(v, k === 'calories' || k === 'sodiumMg' ? 0 : 1);
  }
  const micros = Object.entries(n).filter(([k, v]) => v != null && !(MACROS as readonly string[]).includes(k));
  return { ...macros, micros: JSON.stringify(Object.fromEntries(micros.map(([k, v]) => [k, r(v!, 2)]))) } as NutritionFacts;
}

export const logNutrients = (log: Pick<MealLog, 'items'>) =>
  addNutrients((log.items ?? []).map((i) => nutrientsOf(i?.nutrition)));

// ───────────────────────── items ─────────────────────────

const round = (n: number) => Math.round(n * 100) / 100;

/** How much of it: servings for a recipe, the written amount for a food. */
export const amountOf = (i: MealItem) => (i.kind === 'RECIPE' ? i.servings : i.quantity) || 1;

/** The item at another amount, with its weight and nutrition in proportion. Always scale from the original item. */
export function withAmount(i: MealItem, amount: number): MealItem {
  const factor = amount / amountOf(i);
  return {
    ...i,
    ...(i.kind === 'RECIPE' ? { servings: round(amount) } : { quantity: round(amount) }),
    grams: i.grams == null ? i.grams : Math.round(i.grams * factor * 10) / 10,
    nutrition: i.nutrition ? toFacts(scaleNutrients(nutrientsOf(i.nutrition), factor)) : i.nutrition,
  };
}

/** How far one tap on + or − moves the amount. */
export function amountStep(i: MealItem) {
  if (i.unit === 'G' || i.unit === 'ML') return amountOf(i) >= 100 ? 25 : 10;
  return 0.5;
}

const UNIT_WORD: Record<string, [string, string]> = {
  KATORI: ['katori', 'katori'],
  BOWL: ['bowl', 'bowls'],
  PLATE: ['plate', 'plates'],
  GLASS: ['glass', 'glasses'],
  CUP: ['cup', 'cups'],
  TBSP: ['tbsp', 'tbsp'],
  TSP: ['tsp', 'tsp'],
  SLICE: ['slice', 'slices'],
  G: ['g', 'g'],
  ML: ['ml', 'ml'],
};

const FRACTION: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };
export function formatAmount(n: number) {
  const whole = Math.floor(n);
  const part = FRACTION[String(round(n - whole))];
  if (part) return whole ? `${whole}${part}` : part;
  return String(Math.round(n * 10) / 10);
}

/** "1½ servings", "2 katori", "2". */
export function amountLabel(i: MealItem) {
  const n = amountOf(i);
  if (i.kind === 'RECIPE') return `${formatAmount(n)} ${n > 1 ? 'servings' : 'serving'}`;
  const word = UNIT_WORD[i.unit ?? ''];
  return word ? `${formatAmount(n)} ${word[n > 1 ? 1 : 0]}` : formatAmount(n);
}

/** One serving of a recipe as a meal item. Keeps a copy of the nutrition, so later edits don't rewrite history. */
export function recipeItem(r: Pick<Recipe, 'id' | 'title' | 'nutrition'>, servings = 1): MealItem {
  const per = r.nutrition?.perServing;
  return {
    kind: 'RECIPE',
    recipeId: r.id,
    name: r.title,
    servings,
    nutrition: per ? toFacts(scaleNutrients(nutrientsOf(per), servings)) : null,
  };
}

// ───────────────────────── when ─────────────────────────

/** The meal it probably is at this time of day. */
export function mealTypeNow(d = new Date()): MealType {
  const h = d.getHours();
  return h < 11 ? 'BREAKFAST' : h < 16 ? 'LUNCH' : h < 19 ? 'SNACK' : 'DINNER';
}

/** "Today", "Yesterday" or "Mon, 21 Dec". */
export function dayLabel(date: string) {
  const today = localDate();
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Now for the meal of the moment; its usual hour for an earlier meal or another day. Never in the future. */
function eatenAt(date: string, mealType: MealType) {
  const now = new Date();
  const [y, m, d] = date.split('-').map(Number);
  const usual = new Date(y, m - 1, d, USUAL_HOUR[mealType]);
  if (date === localDate(now) && (mealType === mealTypeNow(now) || usual > now)) return now.toISOString();
  return usual.toISOString();
}

// ───────────────────────── the log ─────────────────────────

type Day = { logs: MealLog[]; status: 'loading' | 'ready' | 'error'; error?: string };
type State = { ownerId: string | null; days: Record<string, Day> };

let state: State = { ownerId: null, days: {} };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function setDay(date: string, patch: Partial<Day>) {
  const day = state.days[date] ?? { logs: [], status: 'loading' as const };
  state = { ...state, days: { ...state.days, [date]: { ...day, ...patch } } };
  listeners.forEach((l) => l());
}

const errText = (errors: readonly { message: string }[] | undefined, fallback: string) =>
  errors?.length ? errors.map((e) => e.message).join('; ') : fallback;

async function owner() {
  const { userId } = await getCurrentUser();
  if (state.ownerId !== userId) state = { ownerId: userId, days: {} }; // someone else signed in
  return userId;
}

/** Loads (or refreshes) one day. What's already shown stays while it loads. */
export async function loadDay(date: string) {
  const same = sameAccount();
  try {
    const ownerId = await owner();
    if (!same()) return;
    if (state.days[date]?.status !== 'ready') setDay(date, { status: 'loading' });
    const logs: MealLog[] = [];
    let nextToken: string | null | undefined;
    do {
      const res = await db().models.MealLog.mealLogsByOwnerDate(
        { ownerId, date: { eq: date } },
        { limit: 100, nextToken: nextToken ?? undefined },
      );
      if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't load your meals."));
      logs.push(...res.data.filter(Boolean));
      nextToken = res.nextToken;
    } while (nextToken);
    if (!same()) return;
    // The index can lag a save by a moment: keep what was saved here in the last few seconds.
    const recent = (state.days[date]?.logs ?? []).filter(
      (l) => savedAt.has(l.id) && Date.now() - savedAt.get(l.id)! < 5000,
    );
    const ids = new Set(recent.map((l) => l.id));
    setDay(date, {
      logs: [...logs.filter((l) => !ids.has(l.id) && !deleted.has(l.id)), ...recent],
      status: 'ready',
      error: undefined,
    });
  } catch (e) {
    if (same()) setDay(date, { status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

const savedAt = new Map<string, number>();
const deleted = new Set<string>();

onAccountChange(() => {
  state = { ownerId: null, days: {} };
  listeners.forEach((l) => l());
});

/** One day's meals, loaded when the screen opens. */
export function useMealDay(date: string) {
  const s = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    void loadDay(date);
  }, [date]);
  return s.days[date];
}

/** Days whose logs are loaded here, with their totals. Goals use these over DailyNutrition, which lags a moment. */
export function useLoadedDays() {
  return useSyncExternalStore(subscribe, () => state).days;
}

/** Adds a day's meals up; undefined when nothing was logged. */
export function dayNutrients(logs: MealLog[] | undefined): Nutrients | undefined {
  return logs?.length ? addNutrients(logs.map(logNutrients)) : undefined;
}

export type MealDraft = {
  id?: string; // set when editing a saved meal
  date: string;
  mealType: MealType;
  items: MealItem[];
  source: LogSource;
};

/** Only the model's own fields: an item read back from the API may carry others the input type refuses. */
function cleanItem(i: MealItem): MealItem {
  return {
    kind: i.kind,
    recipeId: i.recipeId ?? null,
    name: i.name,
    servings: i.servings ?? null,
    quantity: i.quantity ?? null,
    unit: i.unit ?? null,
    grams: i.grams ?? null,
    nutrition: i.nutrition ? toFacts(nutrientsOf(i.nutrition)) : null,
  };
}

/** Saves a new meal, or the changes to a saved one. */
export async function saveMeal(draft: MealDraft) {
  const same = sameAccount();
  await owner();
  const items = draft.items.map(cleanItem);
  const before = draft.id ? Object.values(state.days).flatMap((d) => d.logs).find((l) => l.id === draft.id) : undefined;
  const sameTime = before && before.date === draft.date && before.mealType === draft.mealType;
  const fields = {
    date: draft.date,
    mealType: draft.mealType,
    eatenAt: sameTime ? before.eatenAt : eatenAt(draft.date, draft.mealType),
    items,
    totals: toFacts(addNutrients(items.map((i) => nutrientsOf(i.nutrition)))),
    source: draft.source,
  };
  const res = draft.id
    ? await db().models.MealLog.update({ id: draft.id, ...fields })
    : await db().models.MealLog.create(fields);
  if (!res.data) throw new Error(errText(res.errors, "Couldn't save the meal."));
  const saved = res.data;
  if (!same()) return saved;
  savedAt.set(saved.id, Date.now());
  if (before) setDay(before.date, { logs: state.days[before.date].logs.filter((l) => l.id !== saved.id) });
  setDay(saved.date, { logs: [...(state.days[saved.date]?.logs ?? []), saved] });
  // A day that wasn't loaded yet only has this meal so far: fetch the rest of it.
  if (state.days[saved.date].status !== 'ready') void loadDay(saved.date);
  return saved;
}

export async function deleteMeal(log: Pick<MealLog, 'id' | 'date'>) {
  const res = await db().models.MealLog.delete({ id: log.id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't delete the meal."));
  deleted.add(log.id);
  savedAt.delete(log.id);
  const day = state.days[log.date];
  if (day) setDay(log.date, { logs: day.logs.filter((l) => l.id !== log.id) });
}

/**
 * "I had 2 rotis and dal for dinner yesterday" → items with nutrition, and the meal and day if it says them. Nothing is
 * saved yet. `said` is a recording instead of text. Throws with a message for the user when there is no meal in it.
 */
export async function parseQuickLog(text: string, said?: { uri: string }) {
  if (!said && !/\p{L}/u.test(text)) throw new Error('Nice try. That’s not food.');
  let s3Key: string | undefined;
  const res = await (async () => {
    if (said) [s3Key] = await uploadForImport([{ uri: said.uri, mimeType: 'audio/mp4', ext: said.uri.split('.').pop() || 'm4a' }]);
    return db().queries.parseQuickLog(s3Key ? { s3Key } : { text });
  })().catch(() => null);
  if (s3Key) void remove({ path: s3Key }).catch(() => {}); // only needed for the reading
  if (!res || res.errors?.some((e) => /network/i.test(e.message)))
    throw new Error('Couldn’t reach Supermom. Check your connection and try again.');
  if (!res.data) throw new Error(errText(res.errors, "Couldn't read that. Try again."));
  const items = (res.data.items ?? []).filter((i): i is MealItem => !!i);
  if (!items.length) throw new Error('Nice try. That’s not food.');
  const { mealType, daysAgo } = res.data;
  return { items, mealType: mealType ?? null, date: daysAgo == null ? null : addDays(localDate(), -daysAgo) };
}
