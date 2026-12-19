import { useEffect, useMemo, useState } from 'react';

import { db, type Schema } from './data';
import { cachedRecipes, fetchRecipe, putTranslations, type IngredientLine, type Recipe, type RecipeStep } from './recipes';

/**
 * A recipe in English, Hindi or Hinglish. The backend translates every recipe once, right after it is saved, and keeps
 * the result on the recipe (services/translate), so switching here only picks which text to show.
 */

export type RecipeLanguage = Schema['RecipeVersion']['type']['language'];
const LANGUAGES: RecipeLanguage[] = ['ENGLISH', 'HINDI', 'HINGLISH'];
export const LANGUAGE_LABEL: Record<RecipeLanguage, string> = { ENGLISH: 'English', HINDI: 'हिन्दी', HINGLISH: 'Hinglish' };

type Translated = Pick<Recipe, 'ingredients' | 'steps' | 'translations'>;

/** Which text a translation was made from: the same sum as `fingerprint` in services/translate/recipe.py. */
function fingerprint(r: Translated) {
  const lines = r.ingredients.filter((l) => !!l);
  const steps = r.steps.filter((s) => !!s).sort((a, b) => a.order - b.order);
  let h = 2166136261;
  for (const c of ['v1', ...lines.map((l) => l.raw), ...lines.map((l) => l.group ?? ''), ...steps.map((s) => s.text)].join('\n'))
    h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const current = (r: Translated) => (r.translations?.of === fingerprint(r) ? r.translations : null);

/** The recipe with its ingredients and steps in another language. Amounts, times and order stay the recipe's own. */
function inLanguage<T extends Translated>(recipe: T, language: RecipeLanguage): T {
  const v = current(recipe)?.versions.find((x) => x?.language === language);
  if (!v) return recipe;
  let line = 0;
  let step = 0;
  return {
    ...recipe,
    ingredients: recipe.ingredients.map((l): IngredientLine => {
      if (!l) return l;
      const i = line++;
      const raw = v.ingredients[i] ?? l.raw;
      return { ...l, raw, group: v.groups[i] || l.group, translated: raw !== l.raw } as IngredientLine;
    }),
    steps: recipe.steps
      .filter((s) => !!s)
      .sort((a, b) => a.order - b.order)
      .map((s): RecipeStep => ({ ...s, text: v.steps[step++] ?? s.text })),
  };
}

const JUST_SAVED = 2 * 60_000;

/**
 * The language a recipe page shows, and what its switch needs. `own` is one of the reader's own recipes: it can be
 * translated now if a save didn't manage to (or came before translations existed). Otherwise the switch only appears
 * when the translations are there.
 */
export function useRecipeLanguage<T extends Translated & { id?: string; status?: Recipe['status']; updatedAt?: string | null }>(
  given: T | null,
  own: boolean,
) {
  const [late, setLate] = useState<Recipe['translations']>(null); // just made, for a recipe that isn't in the cache
  const recipe = useMemo(() => (given && !current(given) && late ? { ...given, translations: late } : given), [given, late]);
  const [picked, setPicked] = useState<RecipeLanguage | null>(null);
  const [busy, setBusy] = useState<RecipeLanguage | null>(null);
  const made = useMemo(() => (recipe ? current(recipe) : null), [recipe]);
  const mine: RecipeLanguage = made?.language ?? (recipe ? guess(recipe) : 'ENGLISH');
  const language = made && picked ? picked : mine;
  const shown = useMemo(() => (recipe && language !== mine ? inLanguage(recipe, language) : recipe), [recipe, language, mine]);

  // Just saved: the translation is being made. Pick it up when it's there, so the first tap is instant too.
  const id = own && recipe?.status === 'SAVED' && !made ? recipe.id : undefined;
  const savedAt = recipe?.updatedAt;
  useEffect(() => {
    if (!id || !savedAt || Date.now() - Date.parse(savedAt) > JUST_SAVED) return;
    const timers = [6, 14, 30].map((s) =>
      setTimeout(() => {
        const r = cachedRecipes().find((x) => x.id === id);
        if (r && !current(r)) fetchRecipe(id).catch(() => {});
      }, s * 1000),
    );
    return () => timers.forEach(clearTimeout);
  }, [id, savedAt]);

  const pick = async (next: RecipeLanguage) => {
    if (busy || !recipe) return;
    if (made || next === mine) return setPicked(next);
    setBusy(next);
    try {
      const res = await db().mutations.translateRecipe({ recipeId: recipe.id! });
      if (!res.data) throw new Error(res.errors?.[0]?.message ?? 'Couldn’t translate this recipe.');
      putTranslations(recipe.id!, res.data);
      setLate(res.data);
      setPicked(next);
    } finally {
      setBusy(null);
    }
  };

  const available = !!recipe && (!!made || (own && recipe.status === 'SAVED')) && !!(recipe.ingredients.length || recipe.steps.length);
  return {
    shown,
    /** Null when there is nothing to switch to. */
    languages: available ? { value: language, options: [mine, ...LANGUAGES.filter((l) => l !== mine)], busy, pick } : null,
  };
}

const HINGLISH = /\b(aur|mein|ka|ki|ke|ko|se|par|karo|karein|karen|daalo|dalo|daalein|dalen|pakao|pakayein|bhuno|phir|tak|milao|garam|aanch)\b/gi;

/** The recipe's own language, for the moment before the backend has said. */
function guess(r: Translated): RecipeLanguage {
  const text = r.steps.map((s) => s?.text ?? '').join(' ') || r.ingredients.map((l) => l?.raw ?? '').join(' ');
  const hindi = text.match(/[ऀ-ॿ]/g)?.length ?? 0;
  if (hindi > (text.match(/[a-z]/gi)?.length ?? 0)) return 'HINDI';
  return (text.match(HINGLISH)?.length ?? 0) / Math.max(1, text.split(/\s+/).length) >= 0.12 ? 'HINGLISH' : 'ENGLISH';
}
