import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCurrentUser } from 'aws-amplify/auth';
import { useEffect, useSyncExternalStore } from 'react';

import { onAccountChange, sameAccount } from './account';
import { db } from './data';
import { DONE, type ImportMode } from './imports';
import { deleteRecipe, fetchRecipe } from './recipes';

/**
 * Unfinished add-recipe chats, kept on the phone so the cook can pick up where they left off.
 *
 * A chat is unfinished from the moment it sends a source (a voice note, a link, photos) until the recipe is saved
 * or deleted, or the import fails. There is at most one per way in (Voice, Link, Photo): Home and the My recipes
 * sheet show a red dot on that way's button, and tapping it asks "continue, or start a new one?".
 *
 * Starting a new one throws the old one away: its draft is deleted. If that import is still running, its job id
 * is remembered and the draft is deleted when it lands (`sweepDiscarded`, run when the dots are first read).
 * Stored per signed-in user.
 */

export type ImportSession = {
  /** Which chat wrote it: a chat only clears its own session. */
  chatId: string;
  mode: ImportMode;
  jobId?: string | null;
  recipeId?: string | null;
  savedAt: number;
  /** The chat's own state (messages, phase, questions…), as the screen wrote it. */
  state: unknown;
};

const MODES: ImportMode[] = ['VOICE', 'LINK', 'IMAGE'];
const DISCARD_TTL = 2 * 24 * 3600 * 1000; // an import never takes this long; give up on it after this

async function uid() {
  try {
    return (await getCurrentUser()).userId;
  } catch {
    return null;
  }
}
const key = (user: string, mode: ImportMode) => `import-session:${user}:${mode}`;
const discardKey = (user: string) => `import-discarded:${user}`;

// ───── which modes have one (for the red dots) ─────

type Open = Partial<Record<ImportMode, true>>;
let open: Open = {};
let loaded = false;
const listeners = new Set<() => void>();
const setOpen = (mode: ImportMode, on: boolean) => {
  if (!!open[mode] === on) return;
  open = { ...open };
  if (on) open[mode] = true;
  else delete open[mode];
  listeners.forEach((l) => l());
};

onAccountChange(() => {
  open = {};
  loaded = false;
  listeners.forEach((l) => l());
});

async function refresh() {
  const same = sameAccount();
  const user = await uid();
  const next: Open = {};
  if (user) {
    const found = await AsyncStorage.multiGet(MODES.map((m) => key(user, m)));
    found.forEach(([, v], i) => v && (next[MODES[i]] = true));
  }
  if (!same()) return;
  open = next;
  loaded = true;
  listeners.forEach((l) => l());
}

/** The ways in that have an unfinished chat. Reads the phone's copy on first use. */
export function useUnfinishedImports(): Open {
  useEffect(() => {
    if (!loaded) {
      void refresh();
      void sweepDiscarded();
    }
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}

// ───── read and write ─────

export async function loadSession(mode: ImportMode): Promise<ImportSession | null> {
  const user = await uid();
  if (!user) return null;
  try {
    const raw = await AsyncStorage.getItem(key(user, mode));
    return raw ? (JSON.parse(raw) as ImportSession) : null;
  } catch {
    return null;
  }
}

export async function saveSession(s: ImportSession) {
  const user = await uid();
  if (!user) return;
  setOpen(s.mode, true);
  await AsyncStorage.setItem(key(user, s.mode), JSON.stringify(s)).catch(() => {});
}

/** The chat is finished (saved, deleted, failed): forget it. Only its own chat's session is removed. */
export async function clearSession(mode: ImportMode, chatId: string) {
  const user = await uid();
  if (!user) return;
  const s = await loadSession(mode);
  if (s && s.chatId !== chatId) return;
  setOpen(mode, false);
  await AsyncStorage.removeItem(key(user, mode)).catch(() => {});
}

/** The draft was saved or deleted somewhere else (the recipe form): any chat about it is finished. */
export async function forgetRecipe(recipeId: string) {
  const user = await uid();
  if (!user) return;
  for (const mode of MODES) {
    const s = await loadSession(mode);
    if (s?.recipeId === recipeId) {
      setOpen(mode, false);
      await AsyncStorage.removeItem(key(user, mode)).catch(() => {});
    }
  }
}

/**
 * "Start a new one": throw the unfinished chat away. Its draft is deleted (if it is still a draft); an import
 * still running is remembered, and its draft deleted when it lands.
 */
export async function discardSession(mode: ImportMode, keepChatId?: string) {
  const user = await uid();
  if (!user) return;
  const s = await loadSession(mode);
  if (!s || s.chatId === keepChatId) return;
  setOpen(mode, false);
  await AsyncStorage.removeItem(key(user, mode)).catch(() => {});
  if (s.recipeId) await deleteDraft(s.recipeId);
  else if (s.jobId) {
    const list = await readDiscarded(user);
    list.push({ jobId: s.jobId, at: Date.now() });
    await AsyncStorage.setItem(discardKey(user), JSON.stringify(list)).catch(() => {});
    void sweepDiscarded();
  }
}

async function deleteDraft(recipeId: string) {
  try {
    const r = await fetchRecipe(recipeId);
    if (r?.status === 'DRAFT') await deleteRecipe(recipeId);
  } catch (e) {
    console.warn('discard draft:', e);
  }
}

type Discarded = { jobId: string; at: number };
async function readDiscarded(user: string): Promise<Discarded[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(discardKey(user))) ?? '[]') as Discarded[];
  } catch {
    return [];
  }
}

/** Deletes the drafts of thrown-away imports that have finished since. */
export async function sweepDiscarded() {
  const user = await uid();
  if (!user) return;
  const list = await readDiscarded(user);
  if (!list.length) return;
  const keep: Discarded[] = [];
  for (const d of list) {
    try {
      const job = (await db().models.ImportJob.get({ id: d.jobId })).data;
      if (job?.status === 'READY' && job.recipeId) await deleteDraft(job.recipeId);
      else if (job && !DONE.includes(job.status) && Date.now() - d.at < DISCARD_TTL) keep.push(d);
    } catch {
      if (Date.now() - d.at < DISCARD_TTL) keep.push(d); // offline: try again next time
    }
  }
  await AsyncStorage.setItem(discardKey(user), JSON.stringify(keep)).catch(() => {});
}
