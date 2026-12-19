import { getCurrentUser, signOut as amplifySignOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { toast } from '@/components/ui';
import { sameAccount, setAccount } from '@/lib/account';
import { setArriving } from '@/lib/arrival';
import { authErrorMessage } from '@/lib/auth-errors';
import { unregisterPhone } from '@/lib/notifications';
import { loadOrCreateProfile, type Profile } from '@/lib/profile';

type Status = 'loading' | 'signedOut' | 'signedIn';

type Session = {
  status: Status;
  profile: Profile | null;
  /** True while signed in but the profile could not be loaded (offline, server error). */
  profileError: string | null;
  needsOnboarding: boolean;
  refresh: () => Promise<void>;
  setProfile: (p: Profile) => void;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}

/** Owns "who is signed in" and "their profile", and keeps both in sync with Amplify Auth events. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setAccount((await getCurrentUser()).userId); // empties everything kept for whoever was here before
    } catch {
      setAccount(null);
      setProfile(null);
      setProfileError(null);
      setStatus('signedOut');
      return;
    }
    const same = sameAccount();
    try {
      const p = await loadOrCreateProfile();
      if (!same()) return; // signed out while it loaded
      setProfile(p);
      setProfileError(null);
    } catch (err) {
      if (!same()) return;
      setProfileError(authErrorMessage(err));
    }
    setStatus('signedIn');
  }, []);

  useEffect(() => {
    // Initial check, deferred one tick so no state is set during the effect itself.
    queueMicrotask(() => void refresh());
    return Hub.listen('auth', ({ payload }) => {
      switch (payload.event) {
        case 'signedIn':
        case 'signInWithRedirect':
          refresh();
          break;
        case 'signedOut':
          setAccount(null);
          setArriving(false);
          setProfile(null);
          setProfileError(null);
          setStatus('signedOut');
          break;
        case 'signInWithRedirect_failure':
          setArriving(false);
          toast({ message: "Google sign-in didn't finish. Please try again.", kind: 'error' });
          break;
        case 'tokenRefresh_failure':
          refresh();
          break;
      }
    });
  }, [refresh]);

  const signOut = useCallback(async () => {
    await unregisterPhone().catch(() => undefined); // needs the session, so before signing out
    try {
      await amplifySignOut();
    } catch (err) {
      toast({ message: authErrorMessage(err), kind: 'error' });
    }
  }, []);

  const value = useMemo<Session>(
    () => ({
      status,
      profile,
      profileError,
      needsOnboarding: status === 'signedIn' && !!profile && !profile.onboardingComplete,
      refresh,
      setProfile,
      signOut,
    }),
    [status, profile, profileError, refresh, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
