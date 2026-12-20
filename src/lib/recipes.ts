import { getCurrentUser } from 'aws-amplify/auth';
import { useSyncExternalStore } from 'react';

import outputs from '../../amplify_outputs.json';
import { onAccountChange, sameAccount } from './account';
import { db, type Schema } from './data';
import { inSeason } from './seasonal';

/**
 * F2 recipe book: data access, an in-memory cache of the user's book shared by every screen, and the pure
 * helpers (ingredient parsing, serving scaler, search and filters).
 *
 * The book loads newest first, one page at a time (infinite scroll). Search and filters run on the device
 * (plan F2: fast and offline-friendly for books under ~1000 recipes); while one is active the rest of the
 * book is loaded in the background so results are complete.
 */

export type Recipe = Schema['Recipe']['type'];
/** `translated`: `raw` is in another language than the recipe (src/lib/translate.ts); the other fields still aren't. */
export type IngredientLine = Schema['IngredientLine']['type'] & { translated?: boolean };
export type RecipeStep = Schema['RecipeStep']['type'];
export type Unit = NonNullable<IngredientLine['unit']>;
export type NutritionFacts = Schema['NutritionFacts']['type'];
export type CreatorRef = Schema['CreatorRef']['type'];
export type RecipeInput = Omit<Schema['Recipe']['createType'], 'id' | 'ownerId'>;

export const PAGE_SIZE = 20;

// ───────────────────────── cache ─────────────────────────

type BookState = {
  ownerId: string | null;
  items: Recipe[];
  nextToken: string | null;
  status: 'idle' | 'loading' | 'loadingMore' | 'ready' | 'error';
  loadedAll: boolean;
  error: string | null;
};

const empty: BookState = {
  ownerId: null,
  items: [],
  nextToken: null,
  status: 'idle',
  loadedAll: false,
  error: null,
};
let state: BookState = empty;
const listeners = new Set<() => void>();

function set(patch: Partial<BookState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The cached book. Every screen reads the same copy, so a save on one screen shows everywhere at once. */
export function useRecipeBook() {
  return useSyncExternalStore(subscribe, () => state);
}

/** The cached recipes right now (outside React). */
export function cachedRecipes() {
  return state.items;
}

/**
 * The book's own order (the "Recently added" view): favourites first, then everything else; each group newest
 * first by when the recipe was added (`createdAt`), so editing or favouriting a recipe doesn't move it within
 * its group.
 */
export function bookOrder(list: Recipe[]) {
  return [...list].sort(
    (a, b) => Number(!!b.isFavorite) - Number(!!a.isFavorite) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  );
}

function errText(errors: readonly { message: string }[] | undefined, fallback: string) {
  return errors?.length ? errors.map((e) => e.message).join('; ') : fallback;
}

let pending: Promise<void> | null = null;

async function fetchPage(ownerId: string, nextToken: string | null) {
  const res = await db().models.Recipe.recipesByOwner(
    { ownerId },
    { sortDirection: 'DESC', limit: PAGE_SIZE, nextToken: nextToken ?? undefined },
  );
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't load your recipes."));
  return { items: res.data, nextToken: res.nextToken ?? null };
}

/** Load (or reload) the first page. Clears the cache if a different user is signed in. */
export async function loadFirstPage() {
  const same = sameAccount();
  const userId = (await getCurrentUser().catch(() => null))?.userId;
  if (!userId || !same()) return; // signed out meanwhile
  if (state.ownerId !== userId) state = { ...empty, ownerId: userId };
  set({ status: state.items.length ? 'loadingMore' : 'loading', error: null });
  try {
    const page = await fetchPage(userId, null);
    if (!same()) return;
    set({
      items: bookOrder(page.items),
      nextToken: page.nextToken,
      loadedAll: !page.nextToken,
      status: 'ready',
    });
    void backfillNutrition(page.items);
    // Pages arrive in last-edited order, so a favourite could sit on a later page. Fetch the rest now so
    // favourites-first holds for the whole book (books are small; plan F2 keeps search on the device too).
    if (page.nextToken) void loadAllPages();
  } catch (e) {
    if (same()) set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

/** Load the next page, if there is one. Safe to call repeatedly (scroll events): only one runs at a time. */
export function loadNextPage() {
  if (pending || state.loadedAll || !state.ownerId || state.status === 'loading') return pending ?? Promise.resolve();
  const ownerId = state.ownerId;
  const same = sameAccount();
  set({ status: 'loadingMore' });
  const run = fetchPage(ownerId, state.nextToken)
    .then((page) => {
      if (!same()) return;
      const seen = new Set(state.items.map((r) => r.id));
      set({
        items: bookOrder([...state.items, ...page.items.filter((r) => !seen.has(r.id))]),
        nextToken: page.nextToken,
        loadedAll: !page.nextToken,
        status: 'ready',
      });
      void backfillNutrition(page.items);
    })
    .catch((e) => {
      if (same()) set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    })
    .finally(() => {
      if (pending === run) pending = null;
    });
  pending = run;
  return run;
}

/** Load every remaining page (used while searching or filtering, so results cover the whole book). */
export async function loadAllPages() {
  const same = sameAccount();
  while (same() && state.ownerId && !state.loadedAll && state.status !== 'error' && state.status !== 'loading') {
    await loadNextPage();
  }
}

function upsert(r: Recipe) {
  set({ items: bookOrder([r, ...state.items.filter((x) => x.id !== r.id)]) });
}

/** The recipe from the cache, or fetched if it isn't loaded yet (deep link, or far down the book). */
export async function getRecipe(id: string): Promise<Recipe | null> {
  const cached = state.items.find((r) => r.id === id);
  if (cached) return cached;
  const res = await db().models.Recipe.get({ id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't open this recipe."));
  return res.data;
}

/** Always reads the recipe from the server (after the backend changed it) and refreshes the cache. */
export async function fetchRecipe(id: string): Promise<Recipe | null> {
  const same = sameAccount();
  const res = await db().models.Recipe.get({ id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't open this recipe."));
  if (res.data && same()) upsert(res.data);
  return res.data;
}

/** Keeps translations the backend just made on the cached recipe. */
export function putTranslations(id: string, translations: Recipe['translations']) {
  set({ items: state.items.map((r) => (r.id === id ? { ...r, translations } : r)) });
}

export function useCachedRecipe(id: string | undefined) {
  const book = useRecipeBook();
  return id ? (book.items.find((r) => r.id === id) ?? null) : null;
}

/**
 * Asks the backend nutrition engine (F4) to work out the recipe's nutrition, diet flags and per-ingredient
 * grams. Runs in the background after a save: the recipe is already saved and shown; when the numbers come
 * back (a few seconds) the cached copy is replaced, so every screen updates on its own. A failure only means
 * the recipe keeps its old (or no) nutrition until the next save, so it is logged, not shown.
 */
export function refreshNutrition(id: string) {
  const same = sameAccount();
  return db()
    .mutations.computeNutrition({ recipeId: id })
    .then((res) => {
      if (res.data && same()) upsert(res.data as Recipe);
      else if (res.errors?.length) console.warn('computeNutrition:', errText(res.errors, 'failed'));
    })
    .catch((e) => console.warn('computeNutrition:', e instanceof Error ? e.message : e));
}

const backfilled = new Set<string>();

/**
 * Recipes the nutrition engine hasn't worked out yet: saved before it existed, given placeholder numbers
 * (the development samples), or whose last calculation failed. The engine always saves a `total`, so that marks
 * its result. Asks once per app session, a few at a time, as recipes load.
 */
async function backfillNutrition(list: Recipe[]) {
  const same = sameAccount();
  const todo = list.filter((r) => !r.nutrition?.total && !backfilled.has(r.id) && r.ingredients?.length);
  todo.forEach((r) => backfilled.add(r.id));
  for (let i = 0; i < todo.length && same(); i += 3) {
    await Promise.all(todo.slice(i, i + 3).map((r) => refreshNutrition(r.id)));
  }
}

/** Saves a new recipe. `id` is only for fixed ids (development samples); normally the backend picks one. */
export async function createRecipe(input: RecipeInput, id?: string) {
  const same = sameAccount();
  const res = await db().models.Recipe.create(id ? { ...input, id } : input);
  if (!res.data) throw new Error(errText(res.errors, "Couldn't save the recipe."));
  if (!same()) return res.data;
  upsert(res.data);
  void refreshNutrition(res.data.id);
  return res.data;
}

/**
 * What the cook did about a photo, sent with the save: SKIPPED only when they tapped Skip, PROVIDED once they picked one
 * (even if it didn't upload). The first save of a recipe as SKIPPED is what makes the backend draw a picture. Empty while
 * the backend doesn't know the field yet, so saving works before it is deployed.
 */
export function photoChoice(choice: 'SKIPPED' | 'PROVIDED' | null): Pick<Partial<RecipeInput>, 'photoChoice'> {
  const known = 'photoChoice' in outputs.data.model_introspection.models.Recipe.fields;
  return choice && known ? { photoChoice: choice } : {};
}

const PICTURE_WAITS_S = [8, 6, 6, 8, 10, 15, 20, 30, 45, 60];
/** After a save with the photo skipped: looks for the picture for about three minutes and puts it on every screen. If it
 * takes longer, or the app closes, it's there the next time the book loads. */
export async function waitForPicture(id: string) {
  const same = sameAccount();
  for (const s of PICTURE_WAITS_S) {
    await new Promise((done) => setTimeout(done, s * 1000));
    const before = state.items.find((r) => r.id === id);
    if (!same() || !before || before.imageKey) return;
    const imageKey = (await db().models.Recipe.get({ id }).catch(() => null))?.data?.imageKey;
    if (!imageKey || !same()) continue;
    set({ items: state.items.map((r) => (r.id === id && !r.imageKey ? { ...r, imageKey } : r)) });
    return;
  }
}

export async function updateRecipe(id: string, changes: Partial<RecipeInput>) {
  const same = sameAccount();
  const res = await db().models.Recipe.update({ id, ...changes });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't save your changes."));
  if (!same()) return res.data;
  upsert(res.data);
  // Only what changes the numbers: a favourite toggle or a title edit doesn't need a new calculation.
  if ('ingredients' in changes || 'servings' in changes) void refreshNutrition(id);
  return res.data;
}

export async function deleteRecipe(id: string) {
  const res = await db().models.Recipe.delete({ id });
  if (res.errors?.length) throw new Error(errText(res.errors, "Couldn't delete the recipe."));
  set({ items: state.items.filter((r) => r.id !== id) });
}

let opened: string[] = [];
/** Remembers that a recipe was looked at, for "Recently opened" (until the app closes). */
export function noteOpened(id: string) {
  opened = [id, ...opened.filter((x) => x !== id)].slice(0, 4);
}
export const recentlyOpened = () =>
  opened.flatMap((id) => state.items.filter((r) => r.id === id && r.status !== 'DRAFT'));

onAccountChange(() => {
  opened = [];
  pending = null;
  set(empty);
});

export function toggleFavourite(r: Recipe) {
  return updateRecipe(r.id, { isFavorite: !r.isFavorite });
}

// ───────────────────────── ingredients ─────────────────────────

const FRACTIONS: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

/** Words → unit. Order matters: longer words first so "tbsp" isn't read as "t". */
const UNIT_WORDS: [RegExp, Unit][] = [
  [/^(kgs?|kilograms?|kilos?)\b/i, 'KG'],
  [/^(g|gm|gms|grams?|gr)\b/i, 'G'],
  [/^(ml|millilit(?:re|er)s?)\b/i, 'ML'],
  [/^(l|lit(?:re|er)s?|ltrs?)\b/i, 'L'],
  [/^(tbsps?|tablespoons?|tbs|tb)\b/i, 'TBSP'],
  [/^(tsps?|teaspoons?|ts)\b/i, 'TSP'],
  [/^(katoris?)\b/i, 'KATORI'],
  [/^(cups?|glass(?:es)?)\b/i, 'CUP'],
  [/^(pinch(?:es)?|chutki)\b/i, 'PINCH'],
  [/^(handfuls?|mutthi)\b/i, 'HANDFUL'],
  [/^(bunch(?:es)?)\b/i, 'BUNCH'],
  [/^(cloves?)\b/i, 'CLOVE'],
  [/^(inch(?:es)?|")/i, 'INCH'],
  [/^(slices?)\b/i, 'SLICE'],
  [/^(packets?|packs?)\b/i, 'PACKET'],
  [/^(small)\b/i, 'PIECE_SMALL'],
  [/^(medium)\b/i, 'PIECE_MEDIUM'],
  [/^(large|big)\b/i, 'PIECE_LARGE'],
];

const UNICODE = '[¼½¾⅓⅔⅛]';
const NUMBER_PATTERNS: [RegExp, (m: RegExpMatchArray) => number][] = [
  [/^(\d+)\s+(\d+)\/(\d+)/, (m) => +m[1] + +m[2] / +m[3]], // 1 1/2
  [/^(\d+)\/(\d+)/, (m) => +m[1] / +m[2]], // 1/2
  [new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNICODE})`), (m) => +m[1] + FRACTIONS[m[2]]], // 1½
  [new RegExp(`^(${UNICODE})`), (m) => FRACTIONS[m[1]]], // ½
  [/^(\d+(?:\.\d+)?)/, (m) => +m[1]], // 2, 1.5
];

/** Reads a leading quantity. A range ("2-3", "2 to 3") reads as its first number. */
function readNumber(s: string): { value: number; rest: string } | null {
  for (const [re, value] of NUMBER_PATTERNS) {
    const m = s.match(re);
    if (m) {
      const rest = s.slice(m[0].length).replace(/^\s*(?:-|–|to)\s*\d+(?:\.\d+)?/i, '');
      return { value: value(m), rest: rest.trim() };
    }
  }
  return null;
}

/**
 * Best-effort read of one ingredient line ("2 medium onions, finely chopped") into quantity, unit, name and
 * preparation, so manual recipes can be scaled. The nutrition engine (F4) later fills in grams and the
 * canonical name. Anything it can't read stays as the raw text.
 */
export function parseIngredient(raw: string): IngredientLine {
  const text = raw.trim();
  const line: IngredientLine = { raw: text };
  if (/\bto taste\b|\bas needed\b|\bas required\b/i.test(text)) {
    line.unit = 'TO_TASTE';
    line.name = text.replace(/,?\s*(to taste|as needed|as required)\b/i, '').trim();
    return line;
  }
  let rest = text;
  const num = readNumber(rest) ?? (/^an?\s+/i.test(rest) ? { value: 1, rest: rest.replace(/^an?\s+/i, '') } : null);
  if (num) {
    line.quantity = Math.round(num.value * 1000) / 1000;
    rest = num.rest;
    for (const [re, unit] of UNIT_WORDS) {
      const m = rest.match(re);
      if (m) {
        line.unit = unit;
        rest = rest.slice(m[0].length).trim().replace(/^of\s+/i, '');
        break;
      }
    }
    if (!line.unit) line.unit = 'PIECE';
  }
  const comma = rest.indexOf(',');
  line.name = (comma >= 0 ? rest.slice(0, comma) : rest).trim() || text;
  if (comma >= 0) line.preparation = rest.slice(comma + 1).trim() || undefined;
  return line;
}

/** "tomatoes" → "tomato", "chillies" → "chilli", "onions" → "onion" (for "1 tomato" after scaling down). */
function singular(name: string) {
  return name.replace(/(\w+)$/, (w) =>
    /(toes)$/i.test(w) ? w.slice(0, -2) : /llies$/i.test(w) ? w.slice(0, -2) : /ies$/i.test(w) ? `${w.slice(0, -3)}y` : /[^s]s$/i.test(w) ? w.slice(0, -1) : w,
  );
}

/** Steps a quantity is rounded to when scaled (plan F2: ¼ tsp; whole eggs and onions to the nearest half). */
function stepFor(unit: Unit | null | undefined, q: number) {
  switch (unit) {
    case 'G':
    case 'ML':
      return q >= 100 ? 10 : q >= 20 ? 5 : 1;
    case 'PIECE':
    case 'PIECE_SMALL':
    case 'PIECE_MEDIUM':
    case 'PIECE_LARGE':
    case 'CLOVE':
    case 'SLICE':
    case 'PACKET':
    case 'BUNCH':
    case 'HANDFUL':
    case 'PINCH':
    case 'INCH':
      return 0.5;
    default:
      return 0.25; // kg, L
  }
}

const FRACTION_CHARS: [number, string][] = [
  [0.125, '⅛'],
  [0.25, '¼'],
  [1 / 3, '⅓'],
  [0.5, '½'],
  [2 / 3, '⅔'],
  [0.75, '¾'],
];

/** "1 1/2 cups" → "1½ cups", for lines saved before imports did this. */
export const prettyFractions = (s: string) =>
  s.replace(/(?<![\d/.])(?:(\d{1,2})[ -]+)?(\d)\/(\d)(?![\d/])/g, (all, whole: string | undefined, a: string, b: string) => {
    const ch = FRACTION_CHARS.find(([v]) => +b > 1 && Math.abs(+a / +b - v) < 0.001)?.[1];
    return ch ? `${whole ?? ''}${ch}` : all;
  });

/** 1.5 → "1½", 0.25 → "¼", 250 → "250". */
export function formatQuantity(q: number) {
  const whole = Math.floor(q + 1e-9);
  const frac = q - whole;
  const ch = FRACTION_CHARS.find(([v]) => Math.abs(frac - v) < 0.01)?.[1];
  if (ch) return whole ? `${whole}${ch}` : ch;
  if (frac < 0.01) return String(whole);
  return String(Math.round(q * 10) / 10);
}

const UNIT_LABEL: Record<Unit, [string, string]> = {
  G: ['g', 'g'],
  KG: ['kg', 'kg'],
  ML: ['ml', 'ml'],
  L: ['L', 'L'],
  TSP: ['tsp', 'tsp'],
  TBSP: ['tbsp', 'tbsp'],
  CUP: ['cup', 'cups'],
  KATORI: ['katori', 'katori'],
  PIECE: ['', ''],
  PIECE_SMALL: ['small', 'small'],
  PIECE_MEDIUM: ['medium', 'medium'],
  PIECE_LARGE: ['large', 'large'],
  PINCH: ['pinch', 'pinches'],
  HANDFUL: ['handful', 'handfuls'],
  BUNCH: ['bunch', 'bunches'],
  CLOVE: ['clove', 'cloves'],
  INCH: ['inch', 'inches'],
  SLICE: ['slice', 'slices'],
  PACKET: ['packet', 'packets'],
  TO_TASTE: ['', ''],
};

/** Cups and spoons go to the nearest mark on a measuring set; the rest to their step. */
function roundFor(unit: Unit, q: number) {
  if (unit === 'CUP' || unit === 'KATORI' || unit === 'TBSP' || unit === 'TSP') {
    const whole = Math.floor(q);
    const marks = [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];
    const part = marks.reduce((best, m) => (Math.abs(q - whole - m) < Math.abs(q - whole - best) ? m : best));
    return Math.max(unit === 'TSP' ? 0.125 : 0.25, whole + part);
  }
  const step = stepFor(unit, q);
  return Math.max(step, Math.round(q / step) * step);
}

/** "2 medium", "½ cup", "4": an amount on its own, as the estimates form shows it. */
export function amountText(quantity: number, unit?: Unit | null) {
  return [formatQuantity(quantity), unit && UNIT_LABEL[unit][quantity > 1 ? 1 : 0]].filter(Boolean).join(' ');
}

const HINDI_SPOONS: [string, string][] = [
  ['बड़ा चम्मच', 'बड़े चम्मच'],
  ['छोटा चम्मच', 'छोटे चम्मच'],
];
const LEADING_AMOUNT = new RegExp(
  `^(?:\\d+(?:\\.\\d+)?${UNICODE}?|${UNICODE})(?:\\s*(?:-|–|to|se|से)\\s*(?:\\d+(?:\\.\\d+)?${UNICODE}?|${UNICODE}))?\\s*`,
);

/** A translated line with another amount in front: "2 बड़े चम्मच घी" → "4 बड़े चम्मच घी". Null if it doesn't start with one. */
function withAmount(text: string, unit: Unit, q: number) {
  const rest = text.replace(LEADING_AMOUNT, '');
  if (rest === text) return null;
  let out = rest.replace(/\s*\([^)]*\d[^)]*\)/g, ''); // a weight in brackets was for the first amount
  for (const forms of [UNIT_LABEL[unit], ...HINDI_SPOONS]) {
    const now = forms.find((f) => f && out.toLowerCase().startsWith(`${f.toLowerCase()} `) && forms[0] !== forms[1]);
    if (now) {
      out = forms[q > 1 ? 1 : 0] + out.slice(now.length);
      break;
    }
  }
  return `${formatQuantity(q)} ${out}`;
}

/**
 * The ingredient as it should read at `factor` × the original servings. At ×1 it's the user's own text.
 * Lines without a readable quantity (and "to taste") stay as written.
 */
export function scaledIngredient(line: IngredientLine, factor: number) {
  if (factor === 1 || line.quantity == null || !line.unit || line.unit === 'TO_TASTE') return prettyFractions(line.raw);
  const q = roundFor(line.unit, line.quantity * factor);
  if (line.translated) return withAmount(line.raw, line.unit, q) ?? line.raw;
  const [one, many] = UNIT_LABEL[line.unit];
  const label = q > 1 ? many : one;
  const plural = (line.quantity ?? 0) > 1;
  const name = plural && q <= 1 && line.unit.startsWith('PIECE') ? singular(line.name ?? '') : (line.name ?? '');
  return [formatQuantity(q), label, name].filter(Boolean).join(' ') + (line.preparation ? `, ${line.preparation}` : '');
}

// ───────────────────────── derived fields ─────────────────────────

/** Total time: as set, else prep + cook, else the sum of the steps if every one has a time (a part of it would mislead). */
export function totalTime(r: Pick<Recipe, 'totalTimeMin' | 'prepTimeMin' | 'cookTimeMin' | 'steps'>) {
  if (r.totalTimeMin) return r.totalTimeMin;
  if (r.prepTimeMin || r.cookTimeMin) return (r.prepTimeMin ?? 0) + (r.cookTimeMin ?? 0);
  const steps = (r.steps ?? []).filter((s) => !!s);
  if (!steps.every((s) => s.durationMin)) return null;
  return Math.ceil(steps.reduce((sum, s) => sum + (s.durationMin ?? 0), 0)) || null;
}

export function formatMinutes(min: number | null | undefined) {
  if (!min) return null;
  const sec = Math.round((min % 1) * 60);
  if (min < 1) return `${sec} sec`;
  if (min < 60) return sec ? `${Math.floor(min)} min ${sec} sec` : `${min} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

/** "5", "5 min", "30 sec", "1 hr 10 min" → minutes. Null when empty, undefined when it can't be read. */
export function parseMinutes(text: string): number | null | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return +t || null;
  let total = 0;
  const rest = t.replace(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g, (_, n: string, unit: string) => {
    total += +n * (unit[0] === 'h' ? 60 : unit[0] === 's' ? 1 / 60 : 1);
    return '';
  });
  return total && !/[a-z\d]/.test(rest) ? Math.round(total * 100) / 100 : undefined;
}

export function scaleFacts(f: NutritionFacts | null | undefined, factor: number): NutritionFacts | null {
  if (!f) return null;
  const s = (v: number | null | undefined) => (v == null ? v : v * factor);
  return {
    calories: s(f.calories),
    proteinG: s(f.proteinG),
    carbsG: s(f.carbsG),
    fatG: s(f.fatG),
    fiberG: s(f.fiberG),
    sugarG: s(f.sugarG),
    sodiumMg: s(f.sodiumMg),
    micros: f.micros,
  };
}

/** The one credit line: who shared it with you ("Shared by @aarav"), or else who it's from; null for your own. */
export function attribution(r: Pick<Recipe, 'creator' | 'sharedBy'>) {
  const s = r.sharedBy;
  if (s) return `Shared by ${s.handle ? `@${s.handle}` : s.name}`;
  const c = r.creator;
  return c && c.type !== 'SELF' ? `From ${c.type === 'AI' ? 'Supermom' : c.name}` : null;
}

// ───────────────────────── search & filters ─────────────────────────

export const COURSES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Sweet', 'Drink', 'Side'] as const;
export const DIET_LABEL: Record<string, string> = {
  VEGETARIAN: 'Vegetarian',
  VEGAN: 'Vegan',
  EGG: 'Has egg',
  GLUTEN_FREE: 'Gluten-free',
  DAIRY_FREE: 'Dairy-free',
  JAIN: 'Jain',
  NUT_FREE: 'Nut-free',
};

/** "1 hr · 410 kcal", under a dish's name; only what is known. */
export const dishFacts = (r: Recipe) => [formatMinutes(totalTime(r)), kcalText(r)].filter(Boolean).join(' · ');

/** Calories in one serving; null when they haven't been worked out. */
export const caloriesPerServing = (r: Pick<Recipe, 'nutrition'>) => r.nutrition?.perServing?.calories ?? null;

/** "410 kcal", or null. */
export function kcalText(r: Pick<Recipe, 'nutrition'>) {
  const kcal = caloriesPerServing(r);
  return kcal == null ? null : `${Math.round(kcal)} kcal`;
}

export type SortKey = 'recent' | 'quickest' | 'calories' | 'cooked' | 'name';
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: 'Recently added' },
  { key: 'quickest', label: 'Quickest first' },
  { key: 'calories', label: 'Lowest calories' },
  { key: 'cooked', label: 'Most cooked' },
  { key: 'name', label: 'A–Z' },
];

type Range = { id: string; label: string; min: number; max: number };
/** Total time ranges, in minutes (min exclusive, max inclusive). */
export const TIME_RANGES: Range[] = [
  { id: 't15', label: 'Under 15 min', min: 0, max: 15 },
  { id: 't30', label: '15–30 min', min: 15, max: 30 },
  { id: 't60', label: '30–60 min', min: 30, max: 60 },
  { id: 't60+', label: 'Over 1 hour', min: 60, max: Infinity },
];
/** Calories per serving ranges (min exclusive, max inclusive). */
export const CALORIE_RANGES: Range[] = [
  { id: 'c200', label: 'Under 200 kcal', min: 0, max: 200 },
  { id: 'c400', label: '200–400 kcal', min: 200, max: 400 },
  { id: 'c600', label: '400–600 kcal', min: 400, max: 600 },
  { id: 'c600+', label: 'Over 600 kcal', min: 600, max: Infinity },
];

export type BookFilter = {
  query: string;
  favourites: boolean;
  inSeason: boolean; // uses fresh produce that's in season now (src/lib/seasonal.ts)
  sort: SortKey;
  times: string[]; // TIME_RANGES ids
  calories: string[]; // CALORIE_RANGES ids
  courses: string[];
  cuisines: string[];
  diets: string[];
  tags: string[];
};

export const NO_FILTER: BookFilter = {
  query: '',
  favourites: false,
  inSeason: false,
  sort: 'recent',
  times: [],
  calories: [],
  courses: [],
  cuisines: [],
  diets: [],
  tags: [],
};

/** Groups set in the Filters & Sort panel (sort counts when it isn't the default). For the filter icon's badge. */
export function panelCount(f: BookFilter) {
  return (
    [f.times, f.calories, f.courses, f.cuisines, f.diets, f.tags].filter((g) => g.length).length +
    (f.sort !== 'recent' ? 1 : 0)
  );
}

/** True when something narrows the list. */
export function isFiltering(f: BookFilter) {
  return !!(f.query.trim() || f.favourites || f.inSeason || panelCount(f) - (f.sort !== 'recent' ? 1 : 0));
}

/** Filtering or a non-default sort works on the device, so it needs every page of the book loaded. */
export function needsWholeBook(f: BookFilter) {
  return isFiltering(f) || f.sort !== 'recent';
}

function haystack(r: Recipe) {
  return [
    r.title,
    r.cuisine,
    r.description,
    ...(r.tags ?? []),
    ...(r.course ?? []),
    ...(r.ingredients ?? []).flatMap((i) => [i?.name, i?.raw]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

const inRanges = (value: number | null | undefined, ids: string[], ranges: Range[]) =>
  value != null && ranges.some((r) => ids.includes(r.id) && value > r.min && value <= r.max);

const anyOf = (values: (string | null)[] | null | undefined, wanted: string[]) =>
  (values ?? []).some((v) => !!v && wanted.some((w) => w.toLowerCase() === v.toLowerCase()));

/** Search (every word must match the name, ingredients, tags…), then each filter group. Within a group, any choice matches. */
export function matches(r: Recipe, f: BookFilter, date = '', region: string | null = null) {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const h = haystack(r);
    if (!words.every((w) => h.includes(w))) return false;
  }
  if (f.favourites && !r.isFavorite) return false;
  if (f.inSeason && !inSeason(r, date, region).length) return false;
  if (f.times.length && !inRanges(totalTime(r), f.times, TIME_RANGES)) return false;
  if (f.calories.length && !inRanges(caloriesPerServing(r), f.calories, CALORIE_RANGES)) return false;
  if (f.courses.length && !anyOf(r.course, f.courses)) return false;
  if (f.cuisines.length && !anyOf([r.cuisine ?? null], f.cuisines)) return false;
  if (f.diets.length && !(r.dietFlags ?? []).some((d) => !!d && f.diets.includes(d))) return false;
  if (f.tags.length && !anyOf(r.tags, f.tags)) return false;
  return true;
}

/** The list in the chosen order. "Recently added" keeps the book's own order (favourites, then newest first). */
export function sortRecipes(list: Recipe[], sort: SortKey) {
  const byTime = (r: Recipe) => totalTime(r) ?? Infinity;
  const byKcal = (r: Recipe) => caloriesPerServing(r) ?? Number.MAX_VALUE; // unknown last
  switch (sort) {
    case 'quickest':
      return [...list].sort((a, b) => byTime(a) - byTime(b));
    case 'calories':
      return [...list].sort((a, b) => byKcal(a) - byKcal(b));
    case 'cooked':
      return [...list].sort((a, b) => (b.timesCooked ?? 0) - (a.timesCooked ?? 0));
    case 'name':
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    default:
      return list;
  }
}

/** Courses, cuisines, diet flags and tags that actually occur in the book, for the filter panel. */
export function facets(items: Recipe[]) {
  const tags = new Map<string, string>();
  const cuisines = new Map<string, string>();
  const courses = new Set<string>();
  const diets = new Set<string>();
  for (const r of items) {
    (r.tags ?? []).forEach((t) => t && t !== 'sample' && !tags.has(t.toLowerCase()) && tags.set(t.toLowerCase(), t));
    if (r.cuisine && !cuisines.has(r.cuisine.toLowerCase())) cuisines.set(r.cuisine.toLowerCase(), r.cuisine);
    (r.course ?? []).forEach((c) => c && courses.add(c.toLowerCase()));
    (r.dietFlags ?? []).forEach((d) => d && diets.add(d));
  }
  return {
    tags: [...tags.values()].sort((a, b) => a.localeCompare(b)),
    cuisines: [...cuisines.values()].sort((a, b) => a.localeCompare(b)),
    courses: COURSES.filter((c) => courses.has(c.toLowerCase())),
    diets: [...diets],
  };
}
