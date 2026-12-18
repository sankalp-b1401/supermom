import { deleteUser, fetchUserAttributes, getCurrentUser } from 'aws-amplify/auth';

import { db, type Schema } from './data';

export type Profile = Schema['UserProfile']['type'];
export type ProfileUpdate = Omit<Schema['UserProfile']['updateType'], 'userId'>;
export type Diet = NonNullable<Profile['diet']>;

export const HANDLE_RULE = '3–20 characters. Use lowercase letters, digits and underscores.';
export function normaliseHandle(raw: string) {
  return raw.trim().replace(/^@/, '').toLowerCase();
}
export function validHandle(h: string) {
  return /^[a-z0-9_]{3,20}$/.test(h);
}

function firstError(errors?: readonly { message: string; errorType?: string }[] | null) {
  return errors && errors.length ? errors[0] : null;
}

/**
 * Loads the signed-in user's profile. The post-confirmation trigger normally creates it; if that failed
 * (or the user predates the trigger), create it here so the app never gets stuck.
 */
export async function loadOrCreateProfile(): Promise<Profile> {
  const { userId } = await getCurrentUser();
  const got = await db().models.UserProfile.get({ userId });
  if (got.data) return got.data;
  const gotErr = firstError(got.errors);
  if (gotErr) throw new Error(gotErr.message);

  const attrs = await fetchUserAttributes().catch(() => ({}) as Record<string, string | undefined>);
  const created = await db().models.UserProfile.create({
    userId,
    email: attrs.email ?? null,
    displayName: attrs.name ?? null,
    photoUrl: attrs.picture ?? null,
    timezone: deviceTimezone(),
    onboardingComplete: false,
  });
  if (created.data) return created.data;
  // A concurrent create (e.g. the trigger finished a moment later) is fine: read it back.
  const again = await db().models.UserProfile.get({ userId });
  if (again.data) return again.data;
  throw new Error(firstError(created.errors)?.message ?? 'Could not create your profile.');
}

export async function updateProfile(userId: string, changes: ProfileUpdate): Promise<Profile> {
  const res = await db().models.UserProfile.update({ userId, ...changes });
  if (!res.data) throw new Error(firstError(res.errors)?.message ?? 'Could not save your profile.');
  return res.data;
}

export class HandleTakenError extends Error {
  constructor(handle: string) {
    super(`@${handle} is taken. Try another.`);
    this.name = 'HandleTakenError';
  }
}

/** True if nobody has claimed this handle yet. */
export async function isHandleFree(handle: string): Promise<boolean> {
  const res = await db().models.Handle.get({ handle });
  return !res.data;
}

/**
 * Claims `handle` for the current user and releases `previous`. The handle is the table's primary key,
 * so two people can never get the same one, even if they tap at the same moment.
 */
export async function claimHandle(handle: string, displayName: string | null, previous?: string | null) {
  if (previous === handle) return;
  const res = await db().models.Handle.create({ handle, displayName });
  if (!res.data) {
    const err = firstError(res.errors);
    if (err && /conditional|ConditionalCheckFailed|already exists/i.test(`${err.errorType} ${err.message}`)) {
      throw new HandleTakenError(handle);
    }
    throw new Error(err?.message ?? 'Could not save your handle.');
  }
  if (previous) await db().models.Handle.delete({ handle: previous }).catch(() => undefined);
}

/** Deletes the user's data, then their Cognito account. Irreversible. */
export async function deleteAccountAndData(profile: Profile | null) {
  if (profile?.handle) await db().models.Handle.delete({ handle: profile.handle }).catch(() => undefined);
  // Reminders live in the cloud's scheduler and would otherwise keep firing.
  const { removeRemindersOf } = await import('./reminders');
  await removeRemindersOf().catch(() => undefined);
  const { unregisterPhone } = await import('./notifications');
  await unregisterPhone().catch(() => undefined);
  if (profile) await db().models.UserProfile.delete({ userId: profile.userId });
  await deleteUser();
}

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}
