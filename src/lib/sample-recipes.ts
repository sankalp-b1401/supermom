/**
 * DEVELOPMENT ONLY. Five home recipes kept in a test account's book (see syncSampleRecipes). Every sample is
 * tagged "sample", so they can be found and removed in one go when they're no longer wanted.
 */
import { getCurrentUser } from 'aws-amplify/auth';

import { onAccountChange, sameAccount } from './account';
import { SAMPLE_PREFIX, sampleSlug } from './sample-photos';
import { cachedRecipes, createRecipe, deleteRecipe, loadAllPages, loadFirstPage, parseIngredient, type RecipeInput } from './recipes';

type Sample = {
  title: string;
  course: string[];
  cuisine: string;
  prep: number;
  cook: number;
  servings: number;
  tags: string[];
  ingredients: string[];
  steps: [string, number?][];
};

const SAMPLES: Sample[] = [
  {
    title: 'Rajma chawal',
    course: ['Lunch'],
    cuisine: 'Punjabi',
    prep: 15,
    cook: 45,
    servings: 4,
    tags: ['Sunday', "mom's"],
    ingredients: ['1 cup rajma, soaked overnight', '2 medium onions, finely chopped', '2 tomatoes, pureed', '1 inch ginger, grated', '4 cloves garlic', '1 tsp jeera', '1 tsp rajma masala', '2 tbsp ghee', 'Salt to taste'],
    steps: [['Pressure-cook the rajma with salt for 6 whistles.', 25], ['Heat ghee, crackle jeera, fry onions till golden.', 8], ['Add ginger-garlic and tomato puree; cook till oil separates.', 10], ['Add rajma and masala, simmer and mash a few beans.', 10]],
  },
  {
    title: 'Kanda poha',
    course: ['Breakfast'],
    cuisine: 'Maharashtrian',
    prep: 5,
    cook: 10,
    servings: 2,
    tags: ['quick'],
    ingredients: ['1½ cups thick poha', '1 medium onion, chopped', '1 green chilli, slit', '½ tsp mustard seeds', '¼ tsp haldi', '1 tbsp peanuts', '1 tbsp oil', 'Salt to taste', 'Lemon to taste'],
    steps: [['Rinse poha and let it rest.', 2], ['Temper mustard, peanuts and chilli; add onion.', 4], ['Add haldi, salt and poha; toss and steam covered.', 3], ['Finish with lemon and coriander.']],
  },
  {
    title: 'Adrak chai',
    course: ['Drink'],
    cuisine: 'North Indian',
    prep: 2,
    cook: 6,
    servings: 2,
    tags: ['winter', 'quick'],
    ingredients: ['1 cup water', '1 cup milk', '2 tsp tea leaves', '1 inch ginger, crushed', '2 tsp sugar'],
    steps: [['Boil water with ginger.', 2], ['Add tea leaves and sugar, then milk; boil twice.', 4], ['Strain and serve hot.']],
  },
  {
    title: 'Paneer bhurji',
    course: ['Breakfast', 'Dinner'],
    cuisine: 'Punjabi',
    prep: 10,
    cook: 12,
    servings: 2,
    tags: ['quick', 'protein'],
    ingredients: ['200 g paneer, crumbled', '1 medium onion, chopped', '1 tomato, chopped', '1 green chilli', '½ tsp haldi', '½ tsp garam masala', '1 tbsp butter', 'Salt to taste'],
    steps: [['Cook onion and chilli in butter.', 4], ['Add tomato and spices; cook till soft.', 5], ['Fold in paneer and warm through.', 3]],
  },
  {
    title: 'Gajar halwa',
    course: ['Sweet'],
    cuisine: 'Punjabi',
    prep: 15,
    cook: 60,
    servings: 6,
    tags: ['winter', 'festive'],
    ingredients: ['1 kg carrots, grated', '1 L milk', '¾ cup sugar', '4 tbsp ghee', '¼ tsp elaichi powder', '10 cashews, chopped'],
    steps: [['Cook carrots in milk until it reduces.', 40], ['Add sugar and ghee; stir until glossy.', 15], ['Finish with elaichi and nuts.', 5]],
  },
];

function toInput(s: Sample): RecipeInput {
  return {
    title: s.title,
    status: 'SAVED',
    cuisine: s.cuisine,
    course: s.course,
    prepTimeMin: s.prep,
    cookTimeMin: s.cook,
    totalTimeMin: s.prep + s.cook,
    servings: s.servings,
    ingredients: s.ingredients.map(parseIngredient),
    steps: s.steps.map(([text, min], i) => ({ order: i + 1, text, durationMin: min ?? null })),
    tags: [...s.tags, 'sample'],
    imageKey: SAMPLE_PREFIX + sampleSlug(s.title),
    dietFlags: [],
    isFavorite: s.tags.includes("mom's"),
    timesCooked: 0,
    creator: { type: 'SELF', name: 'Me' },
    source: { type: 'MANUAL' },
  };
}

/** Kept on globalThis so a Metro hot reload of this file can't start a second, overlapping run. */
const g = globalThis as { __sampleSync?: Promise<void> };
onAccountChange(() => {
  g.__sampleSync = undefined;
});

/** One fixed id per account and dish, so the backend itself refuses a second copy. */
const sampleId = (userId: string, title: string) => `sample-${userId}-${sampleSlug(title)}`;

/**
 * Development only, once per app start and account: makes the book hold exactly one copy of each of the 5 sample recipes.
 * Re-reads the whole book from the server, deletes any other recipe tagged "sample" (older "for guests" copies,
 * dropped dishes, duplicates) and adds whichever of the 5 are missing. Recipes you typed in yourself are never
 * touched.
 */
export function syncSampleRecipes() {
  g.__sampleSync ??= runSync().catch((e) => {
    g.__sampleSync = undefined; // let a later start try again
    throw e;
  });
  return g.__sampleSync;
}

async function runSync() {
  const same = sameAccount();
  const { userId } = await getCurrentUser();
  await loadFirstPage();
  await loadAllPages();
  const wanted = new Set(SAMPLES.map((x) => x.title));
  // Prefer keeping the copy with the fixed id, so later runs recognise it.
  const samples = cachedRecipes()
    .filter((r) => r.tags?.includes('sample'))
    .sort((a, b) => Number(b.id === sampleId(userId, b.title)) - Number(a.id === sampleId(userId, a.title)));
  const seen = new Set<string>();
  let changed = false;
  for (const r of samples) {
    if (!same()) return;
    if (wanted.has(r.title) && !seen.has(r.title)) {
      seen.add(r.title);
      continue;
    }
    await deleteRecipe(r.id);
    changed = true;
  }
  for (const x of SAMPLES) {
    if (!same()) return;
    if (seen.has(x.title)) continue;
    try {
      await createRecipe(toInput(x), sampleId(userId, x.title));
      changed = true;
    } catch {
      // Already exists (another run got there first): nothing to do.
    }
  }
  if (changed) await loadFirstPage();
}
