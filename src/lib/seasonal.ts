import festivalSeed from '../../data/seed/festivals_2026_27.json';
import produceSeed from '../../data/seed/seasonal_produce.json';
import drinkSeed from '../../data/seed/warm_drinks.json';
import type { Recipe } from './recipes';

/**
 * F10 Winter Kitchen: what's in season, the next festival and a warm drink, for the cook's part of India. The same files
 * and rules as services/seasonal/calendar.py, which tells the agent. "In season" is worked out when shown, never saved
 * on a recipe: a tag would be wrong a few months later.
 */

type Produce = { name: string; months: number[]; match: string[]; dish: string; local?: string; regions?: string[] };
type Festival = { name: string; date: string; dishes: string[]; regions?: string[]; note?: string };

const PRODUCE: Produce[] = produceSeed.produce;
const FESTIVALS: Festival[] = festivalSeed.festivals;
const REGIONS: Record<string, string> = produceSeed.regions;
const PROCESSED = new RegExp(`\\b(${produceSeed.processed.join('|')})\\b`); // "corn flour" isn't fresh corn
const FESTIVAL_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Days since 1970 for a local "YYYY-MM-DD", for counting and taking turns. */
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const monthOf = (date: string) => Number(date.slice(5, 7));

export const isWinter = (date: string) => [11, 12, 1, 2].includes(monthOf(date));
/** The parts of India their home cuisines ("Punjabi, Gujarati") belong to: "north, west", or null when not known. */
export const regionOf = (homeCuisine: string | null | undefined) =>
  [...new Set((homeCuisine ?? '').split(', ').flatMap((c) => REGIONS[c] ?? []))].join(', ') || null;
const here = (e: { regions?: string[] }, region: string | null) =>
  !region || !e.regions || region.split(', ').some((r) => e.regions?.includes(r));

/** What is in season, things special to the region first. */
export function produceNow(date: string, region: string | null) {
  const found = PRODUCE.filter((p) => p.months.includes(monthOf(date)) && here(p, region));
  return region ? [...found.filter((p) => p.regions), ...found.filter((p) => !p.regions)] : found;
}

/** One of them, a different one each week. */
export function produceOfWeek(date: string, region: string | null) {
  const list = produceNow(date, region);
  return list.length ? list[Math.floor(dayNumber(date) / 7) % list.length] : null;
}

export function nextFestival(date: string, region: string | null) {
  const next = FESTIVALS.map((f) => ({ ...f, daysAway: dayNumber(f.date) - dayNumber(date) }))
    .filter((f) => f.daysAway >= 0 && f.daysAway <= FESTIVAL_DAYS && here(f, region))
    .sort((a, b) => a.daysAway - b.daysAway);
  return next[0] ?? null;
}

export const drinkOfDay = (date: string) => drinkSeed.drinks[dayNumber(date) % drinkSeed.drinks.length];

const matchers = new Map<string, RegExp>();
function matcher(p: Produce) {
  let re = matchers.get(p.name);
  if (!re) {
    const words = p.match.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    matchers.set(p.name, (re = new RegExp(`\\b(${words})(s|es)?\\b`)));
  }
  return re;
}

/** Names of the in-season produce a recipe uses. */
export function inSeason(recipe: Pick<Recipe, 'ingredients'>, date: string, region: string | null) {
  const text = (recipe.ingredients ?? [])
    .map((l) => (l?.raw || l?.name || '').toLowerCase())
    .filter((t) => !PROCESSED.test(t))
    .join('\n');
  return produceNow(date, region)
    .filter((p) => matcher(p).test(text))
    .map((p) => p.name);
}
