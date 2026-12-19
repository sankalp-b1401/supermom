import { useFonts } from 'expo-font';
import { DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import { ShareIntentProvider, useShareIntentContext } from 'expo-share-intent';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useSyncExternalStore } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FlyingScreen } from '@/components/FlyingScreen';
import { NetworkFrame } from '@/components/NetworkBanner';
import { Page } from '@/components/Page';
import { Apron, Link, Recovery, ToastProvider } from '@/components/ui';
import { configureAmplify } from '@/lib/amplify';
import { useNotifications } from '@/lib/notifications';
import { onPendingShare, pendingShare, setPendingShare } from '@/lib/pending-share';
import { SessionProvider, useSession } from '@/providers/SessionProvider';
import { colors } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync();
const { hasBackend } = configureAmplify();
if (__DEV__ && !hasBackend) console.warn('[amplify] No backend in amplify_outputs.json yet: run `npx ampx sandbox`.');

/** One file per weight; the names are the `fonts` in theme/tokens. */
const FONTS = {
  'DMSans-400': require('@/assets/fonts/DMSans-400.ttf'),
  'DMSans-600': require('@/assets/fonts/DMSans-600.ttf'),
  'DMSans-670': require('@/assets/fonts/DMSans-670.ttf'),
  'DMSans-760': require('@/assets/fonts/DMSans-760.ttf'),
  'Fraunces-580': require('@/assets/fonts/Fraunces-580.ttf'),
  'Fraunces-430': require('@/assets/fonts/Fraunces-430.ttf'),
  'Baloo2-500': require('@/assets/fonts/Baloo2-500.ttf'),
};

const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.maroon,
    background: colors.background,
    card: colors.white,
    text: colors.ink,
    border: colors.line,
    notification: colors.heart,
  },
};

/** Chooses which part of the app the user may see: sign-in, onboarding, or the main tabs. */
function RootNavigator() {
  const { status, profile, profileError, needsOnboarding, refresh, signOut } = useSession();

  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync();
  }, [status]);

  // F3: something was shared to Supermom (a YouTube link, a web page, photos): open the import screen.
  const { hasShareIntent } = useShareIntentContext();
  const ready = status === 'signedIn' && !!profile && !needsOnboarding;
  useNotifications(ready); // F8
  useEffect(() => {
    if (ready && hasShareIntent) router.push({ pathname: '/recipe/import', params: { shared: '1' } });
  }, [ready, hasShareIntent]);

  // F9: a shared recipe's link opened the app.
  const shareCode = useSyncExternalStore(onPendingShare, pendingShare, pendingShare);
  useEffect(() => {
    if (!ready || !shareCode) return;
    setPendingShare(null);
    router.push({ pathname: '/r/[code]', params: { code: shareCode } });
  }, [ready, shareCode]);

  if (status === 'loading') return null; // splash stays up

  // Signed in, but the profile could not be loaded (offline or a server error).
  if (status === 'signedIn' && !profile) {
    return (
      <Page contentStyle={{ justifyContent: 'center', alignItems: 'center', gap: 28 }}>
        <Apron width={54} />
        <Recovery
          art="envelope"
          title="Profile unavailable"
          message={profileError ?? 'Check your connection, then reload your account.'}
          onRetry={refresh}>
          <Link title="Sign out" onPress={signOut} />
        </Recovery>
      </Page>
    );
  }

  const signedIn = status === 'signedIn';
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(public)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && needsOnboarding}>
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !needsOnboarding}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="preferences" />
        <Stack.Screen name="kit" />
        <Stack.Screen name="recipe/[id]" />
        <Stack.Screen name="recipe/edit" />
        <Stack.Screen name="recipe/import" />
        <Stack.Screen name="goal/[id]" />
        <Stack.Screen name="goal/edit" />
        <Stack.Screen name="r/[code]" />
        <Stack.Screen name="reminders" />
        <Stack.Screen name="chat/[id]" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [loaded, failed] = useFonts(FONTS);
  if (!loaded && !failed) return null; // splash stays up; if they can't load, the phone's own font stands in
  return (
    <ShareIntentProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <ThemeProvider value={navTheme}>
            <ErrorBoundary>
              <ToastProvider>
                <SessionProvider>
                  <NetworkFrame>
                    <RootNavigator />
                  </NetworkFrame>
                  <FlyingScreen />
                </SessionProvider>
              </ToastProvider>
            </ErrorBoundary>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </ShareIntentProvider>
  );
}
