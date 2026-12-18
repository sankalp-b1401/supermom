import { Share } from 'react-native';

import { agentUrl } from './agent';
import { db, type Schema } from './data';
import { fetchRecipe } from './recipes';

/**
 * F9 sharing: a link to a snapshot of a recipe. The backend (services/sharing) makes the snapshot and decides who gets
 * the credit; the app only passes codes around.
 */

type Nullable<T> = { [K in keyof T]: T[K] | null };
export type SharedRecipe = Schema['SharedRecipe']['type'];
export type SharedSnapshot = SharedRecipe['snapshot'];
export type Person = Nullable<Pick<SharedRecipe['creator'], 'handle'>> & { name: string };

const CODE = /[1-9A-HJ-NP-Za-km-z]{8}/;

/** The code in whatever was pasted: the code itself, the link, or the whole message it came in. */
export function readCode(text: string): string | null {
  const t = text.trim();
  if (new RegExp(`^${CODE.source}$`).test(t)) return t;
  return t.match(new RegExp(`/r/(${CODE.source})(?![0-9A-Za-z])`))?.[1] ?? null;
}

const errText = (errors: readonly { message: string }[] | undefined, fallback: string) =>
  errors?.length ? errors.map((e) => e.message).join('; ') : fallback;

/** Makes a link to the recipe as it is now. Returns its code. */
export async function createShare(recipeId: string, includeNotes: boolean) {
  const res = await db().mutations.shareRecipe({ recipeId, includeNotes });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't make the link. Try again."));
  return res.data.code;
}

/** Opens the phone's share sheet. The https page behind the link opens the app; chat apps don't link supermom://. */
export async function sendShare(title: string, code: string) {
  const link = agentUrl ? `${agentUrl}/r/${code}` : `supermom://r/${code}`;
  await Share.share({
    message: `I'm sharing my recipe for ${title} with you on Supermom.\n${link}\n\nOr enter this code in the app: ${code}`,
  });
}

export async function getShared(code: string) {
  const res = await db().queries.getSharedRecipe({ code });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't open this recipe. Try again."));
  return res.data;
}

/** Adds a copy to the book (or finds the one already there) and loads it, so it shows everywhere at once. */
export async function acceptShare(code: string) {
  const res = await db().mutations.acceptShare({ code });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't add this recipe. Try again."));
  await fetchRecipe(res.data.recipeId).catch(() => null); // the recipe page loads it itself if this fails
  return res.data;
}
