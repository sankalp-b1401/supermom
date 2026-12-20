/**
 * Dishes from the user's own book that help with a nutrition goal. Pure functions, no imports. Nothing is made up: a book
 * without a suitable dish gives an empty list.
 *
 * A dish has to pass every check below (who is eating, how healthy it is, whether it really helps) before it is ranked by
 * how much of the goal it covers, its health benefits and its cooking time. A lot of protein alone is never enough.
 *
 * Amounts are for one serving, and a serving is judged as one of three meals: at most a third of a day's limit.
 */

type Amounts = Record<string, number | undefined>;

export type SuggestGoal = {
  nutrientKey: string;
  comparator: 'AT_LEAST' | 'AT_MOST' | 'RANGE';
  target: number;
  targetMax?: number | null;
  current: number;
  /** Days in the goal's period, and how many are left with today. */
  days: number;
  daysLeft: number;
};

export type SuggestDish = {
  id: string;
  title: string;
  draft: boolean;
  favourite: boolean;
  course: string[];
  minutes: number | null;
  facts: Amounts;
  /** How sure the nutrition engine is, 0–1. */
  confidence: number;
  dietFlags: string[];
  ingredients: { name: string; grams: number | null }[];
  servings: number;
};

export type Eater = {
  diet?: string | null;
  allergies?: string[];
  dislikes?: string[];
  /** What is left of their own calorie limit today; null without one. */
  caloriesLeft?: number | null;
};

export type Suggestion = {
  id: string;
  title: string;
  /** Of the goal's nutrient, in one serving. */
  amount: number;
  /** Share of what is left for today (at least), or of what today allows (at most). 0–1. */
  share: number;
  benefits: string[];
  favourite: boolean;
  score: number;
};

const DAY = { calories: 2000, fatG: 78, sodiumMg: 2000, sugarG: 50 }; // a day's limits for an adult (WHO; fat: FDA daily value)
const MEAL = 1 / 3;
const MAX_MEAL_CALORIES = 700;
const REFINED_G = 20; // refined flour, pasta, bread or noodles in a serving: more than a little thickening
const ADDED_SUGAR_G = 8; // about two teaspoons
const SURE = 0.6;
const MAX_MINUTES = 90;
const WORTH = 0.15; // of a day's target
const MAX_SUGGESTIONS = 5;

/** A day's reference for the vitamins and minerals (FDA daily values). 15 % of one in a serving counts as a good source. */
const MICRO_DAY: Record<string, [number, string]> = {
  vitA_mcg: [900, 'Vitamin A'],
  vitC_mg: [90, 'Vitamin C'],
  vitD_mcg: [20, 'Vitamin D'],
  vitB12_mcg: [2.4, 'Vitamin B12'],
  folate_mcg: [400, 'Folate'],
  iron_mg: [18, 'Iron'],
  calcium_mg: [1300, 'Calcium'],
  potassium_mg: [4700, 'Potassium'],
  magnesium_mg: [420, 'Magnesium'],
  zinc_mg: [11, 'Zinc'],
};

const WHOLE = /\b(whole|brown|multigrain|millet|ragi|oats?)\b/i;
const REFINED = /\b(maida|refined flour|all[- ]purpose flour|white flour|pasta|macaroni|spaghetti|penne|noodles?|vermicelli|bread|buns?|pav|biscuits?)\b/i;
const SWEETENER = /\b(sugar|jaggery|honey|syrup|condensed milk|chocolate)\b/i;

const gramsOf = (d: SuggestDish, kind: RegExp, not?: RegExp) =>
  d.ingredients.reduce((sum, i) => sum + (kind.test(i.name) && !not?.test(i.name) ? (i.grams ?? 0) : 0), 0) / Math.max(1, d.servings);

/** Diet, allergies and dislikes. With an allergy, a dish whose ingredients aren't all known is left out. */
function suits(d: SuggestDish, e: Eater) {
  const has = (f: string) => d.dietFlags.includes(f);
  const diet = (e.diet ?? '').toLowerCase();
  if (diet === 'vegetarian' && !has('VEGETARIAN')) return false;
  if (diet === 'eggetarian' && !has('VEGETARIAN') && !has('EGG')) return false;
  if (diet === 'vegan' && !has('VEGAN')) return false;
  if (diet === 'jain' && !has('JAIN')) return false;
  const named = (word: string) => {
    const stem = word.trim().toLowerCase().replace(/(es|s)$/, '');
    return stem.length > 1 && [d.title, ...d.ingredients.map((i) => i.name)].some((n) => n.toLowerCase().includes(stem));
  };
  for (const a of e.allergies ?? []) {
    const flag = { peanuts: 'NUT_FREE', 'tree nuts': 'NUT_FREE', dairy: 'DAIRY_FREE', gluten: 'GLUTEN_FREE' }[a.toLowerCase()];
    if (/^eggs?$/i.test(a)) {
      if (!d.dietFlags.length || has('EGG') || d.ingredients.some((i) => /\begg( yolk| white)?s?\b/i.test(i.name))) return false;
      continue;
    }
    if (flag ? !has(flag) : !d.dietFlags.length || named(a)) return false;
    if (/^shellfish$/i.test(a) && !has('VEGETARIAN') && ['prawn', 'shrimp', 'crab', 'lobster'].some(named)) return false;
  }
  return !(e.dislikes ?? []).some(named);
}

/** Not a sweet, not a refined-flour dish, and within a meal's share of calories, fat, salt and added sugar. */
function wholesome(d: SuggestDish) {
  const f = d.facts;
  if (d.course.some((c) => /sweet|dessert/i.test(c))) return false;
  if (!f.calories || f.calories > MAX_MEAL_CALORIES) return false;
  if ((f.fatG ?? 0) > DAY.fatG * MEAL || (f.sodiumMg ?? 0) > DAY.sodiumMg * MEAL) return false;
  if (gramsOf(d, SWEETENER) > ADDED_SUGAR_G) return false;
  return gramsOf(d, REFINED, WHOLE) < REFINED_G;
}

/** What else the dish is good for, strongest first. The goal's own nutrient doesn't count. */
function benefitsOf(f: Amounts, key: string) {
  const out: [string, number][] = [];
  if (key !== 'fiberG' && (f.fiberG ?? 0) >= 4) out.push(['Fibre', (f.fiberG ?? 0) / 28]);
  if (key !== 'proteinG' && (f.proteinG ?? 0) >= 8) out.push(['Protein', (f.proteinG ?? 0) / 60]);
  for (const [k, [day, label]] of Object.entries(MICRO_DAY)) {
    const share = (f[k] ?? 0) / day;
    if (k !== key && share >= 0.15) out.push([label, share]);
  }
  return out.sort((a, b) => b[1] - a[1]).map(([label]) => label);
}

/** The share of the goal one serving covers, or null when it doesn't really help. */
function helps(d: SuggestDish, g: SuggestGoal) {
  const amount = d.facts[g.nutrientKey];
  const calories = d.facts.calories ?? 0;
  if (amount == null) return null;
  const perDay = g.target / g.days;

  if (g.comparator === 'AT_MOST') {
    const left = (g.target - g.current) / g.daysLeft;
    // Fits what is left, and leaves room for the other meals.
    return amount <= left && amount <= perDay * 0.4 ? amount / left : null;
  }
  // Eating more sugar or salt is never something to suggest.
  if (g.nutrientKey === 'sugarG' || g.nutrientKey === 'sodiumMg') return null;
  if (g.comparator === 'RANGE' && g.current + amount > (g.targetMax || g.target)) return null;
  if (amount < perDay * WORTH) return null;
  // It must bring a bigger share of the nutrient than of the day's calories, or anything in bulk would do.
  if (g.nutrientKey !== 'calories' && amount / perDay < calories / DAY.calories) return null;
  // Carbs worth eating come with fibre.
  if (g.nutrientKey === 'carbsG' && (d.facts.fiberG ?? 0) < 4) return null;
  return Math.min(1, amount / Math.max((g.target - g.current) / g.daysLeft, perDay * WORTH));
}

/** Up to five dishes: favourites that pass every check first, then the rest, best first. Empty once the goal is reached, the limit is used up, or nothing in the book fits. */
export function suggest(goal: SuggestGoal, dishes: SuggestDish[], eater: Eater = {}): Suggestion[] {
  if (goal.current >= goal.target) return [];
  const out: Suggestion[] = [];
  for (const d of dishes) {
    if (d.draft || d.confidence < SURE || (d.minutes ?? 0) > MAX_MINUTES) continue;
    if (!suits(d, eater) || !wholesome(d)) continue;
    if (eater.caloriesLeft != null && (d.facts.calories ?? 0) > eater.caloriesLeft) continue;
    const share = helps(d, goal);
    const benefits = benefitsOf(d.facts, goal.nutrientKey);
    if (share == null || !benefits.length) continue;
    // Under a limit, filling it up is no merit: the good of the dish decides.
    const reach = goal.comparator === 'AT_MOST' ? 1 - share : share;
    const health = Math.min(1, benefits.length / 5);
    const quick = d.minutes == null ? 0.3 : 1 - d.minutes / MAX_MINUTES;
    const score = goal.comparator === 'AT_MOST' ? 0.2 * reach + 0.55 * health + 0.25 * quick : 0.4 * reach + 0.35 * health + 0.25 * quick;
    out.push({ id: d.id, title: d.title.trim().toLowerCase(), amount: d.facts[goal.nutrientKey] ?? 0, share, benefits, favourite: d.favourite, score });
  }
  const seen = new Set<string>(); // the same dish saved twice is one suggestion
  return out
    .sort((a, b) => Number(b.favourite) - Number(a.favourite) || b.score - a.score || a.id.localeCompare(b.id))
    .filter((s) => !seen.has(s.title) && seen.add(s.title))
    .slice(0, MAX_SUGGESTIONS);
}
