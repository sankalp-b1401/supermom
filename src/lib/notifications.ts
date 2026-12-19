import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { router, type Href } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { toast } from '@/components/ui';

import { onAccountChange } from './account';
import { db } from './data';
import { checkIn, loadGoals } from './goals';
import { snoozeReminder } from './reminders';

/**
 * F8 on the phone: permission, this phone's push token, and what happens when a notification is tapped.
 * The pushes come from services/reminders/dispatch.py, which sets the channel, category and data used here.
 *
 * On the web, or in a build made before expo-notifications was added, the native part is missing: `N` is null and
 * reminders simply don't arrive, instead of the app failing to start.
 */
type Notifications = typeof import('expo-notifications');
type Response = import('expo-notifications').NotificationResponse;

const N: Notifications | null =
  Platform.OS !== 'web' && requireOptionalNativeModule('ExpoPushTokenManager')
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('expo-notifications') as Notifications)
    : null;

const CHANNEL = 'reminders';
const SNOOZE_MIN = 30;

N?.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// ───────────────────────── permission ─────────────────────────

/** unavailable: this build or platform can't. ask: we may still show the system prompt. blocked: only in Settings. */
export type Permission = 'unknown' | 'unavailable' | 'granted' | 'ask' | 'blocked';
let permission: Permission = N ? 'unknown' : 'unavailable';
const listeners = new Set<() => void>();

function setPermission(p: { granted: boolean; canAskAgain: boolean }) {
  permission = p.granted ? 'granted' : p.canAskAgain ? 'ask' : 'blocked';
  listeners.forEach((l) => l());
  return permission;
}

const refreshPermission = async () => (N ? setPermission(await N.getPermissionsAsync()) : permission);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const usePermission = () => useSyncExternalStore(subscribe, () => permission);

// ───────────────────────── this phone ─────────────────────────

let prepared: Promise<unknown> | null = null;
/** The Android channel (it must exist before the permission prompt) and the notification's buttons. */
function prepare() {
  if (!N) return Promise.resolve();
  const snooze = { identifier: 'snooze', buttonTitle: `Snooze ${SNOOZE_MIN} min` };
  prepared ??= Promise.all([
    N.setNotificationChannelAsync(CHANNEL, { name: 'Reminders', importance: N.AndroidImportance.HIGH }),
    // Both open the app: Android may not run a button's code while the app is closed.
    N.setNotificationCategoryAsync('habit', [{ identifier: 'done', buttonTitle: 'Done' }, snooze]),
    N.setNotificationCategoryAsync('reminder', [snooze]),
  ]).catch((e) => {
    prepared = null;
    throw e;
  });
  return prepared;
}

let token: string | null = null; // registered for whoever is signed in now
onAccountChange(() => {
  token = null; // the next person registers this phone for themselves
});

/** Tells the backend to send this person's reminders to this phone. */
async function register() {
  if (!N || token) return;
  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;
  const found = (await N.getExpoPushTokenAsync({ projectId })).data;
  const res = await db().mutations.registerDevice({ token: found, platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID' });
  if (!res.data) throw new Error(res.errors?.[0]?.message ?? "Couldn't set up notifications on this phone.");
  token = found;
}

/** After a reminder is saved: asks for permission if needed, and registers the phone. Says so if it can't. */
export async function enableNotifications() {
  if (!N) return;
  try {
    await prepare();
    let p = await refreshPermission();
    if (p === 'ask') p = setPermission(await N.requestPermissionsAsync());
    if (p === 'granted') await register();
  } catch (e) {
    console.warn('[notifications]', e);
    toast({ message: "Your reminder is saved, but I couldn't set up notifications on this phone. Try again later.", kind: 'error' });
  }
}

/** The "Turn on" button: the system prompt, or Settings once Android won't show it again. */
export const turnOnNotifications = () => (permission === 'blocked' ? Linking.openSettings() : enableNotifications());

/** Before signing out: this phone stops getting this person's reminders. */
export async function unregisterPhone() {
  const mine = token;
  token = null;
  if (mine) await db().models.DeviceToken.delete({ token: mine });
}

// ───────────────────────── taps ─────────────────────────

const handled = new Set<string>();

async function respond(r: Response) {
  if (!N) return;
  const { identifier, content } = r.notification.request;
  const key = `${identifier} ${r.actionIdentifier}`;
  if (handled.has(key)) return; // a cold start reports the same tap twice
  handled.add(key);
  N.clearLastNotificationResponse();

  const data = (content.data ?? {}) as { reminderId?: string; goalId?: string; url?: string };
  try {
    if (r.actionIdentifier === 'done' && data.goalId) {
      void N.dismissNotificationAsync(identifier).catch(() => undefined);
      await loadGoals(); // first, so the check-in isn't overwritten by goals still loading
      await checkIn(data.goalId, 1, 'NOTIFICATION');
      toast({ message: 'Counted. Nice one!', kind: 'success' });
    } else if (r.actionIdentifier === 'snooze' && data.reminderId) {
      void N.dismissNotificationAsync(identifier).catch(() => undefined);
      await snoozeReminder(data.reminderId, SNOOZE_MIN);
      toast(`I'll remind you again in ${SNOOZE_MIN} minutes.`);
    } else if (r.actionIdentifier === N.DEFAULT_ACTION_IDENTIFIER && data.url?.startsWith('/')) {
      router.push(data.url as Href);
    }
  } catch (e) {
    toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
  }
}

/** Runs once the person is signed in and past onboarding (`ready`): registers the phone and handles taps. */
export function useNotifications(ready: boolean) {
  useEffect(() => {
    if (!ready || !N) return;
    const check = async () => {
      try {
        if ((await refreshPermission()) !== 'granted') return; // asked for when the first reminder is set
        await prepare();
        await register();
      } catch (e) {
        console.warn('[notifications]', e); // offline, say: tried again when the app next comes to the front
      }
    };
    void check();
    const app = AppState.addEventListener('change', (s) => s === 'active' && void check());
    const last = N.getLastNotificationResponse(); // the tap that started the app
    if (last) void respond(last);
    const taps = N.addNotificationResponseReceivedListener((r) => void respond(r));
    return () => {
      app.remove();
      taps.remove();
    };
  }, [ready]);
}
