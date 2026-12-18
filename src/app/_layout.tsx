import { DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import { ShareIntentProvider, useShareIntentContext } from 'expo-share-intent';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { NetworkBanner } from '@/components/NetworkBanner';
import { Button, EmptyState, ToastProvider } from '@/components/ui';
import { configureAmplify } from '@/lib/amplify';
import { useNotifications } from '@/lib/notifications';
import { onPendingShare, pendingShare, setPendingShare } from '@/lib/pending-share';
import { SessionProvider, useSession } from '@/providers/SessionProvider';
import { colors, spacing } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync();
const { hasBackend } = configureAmplify();
if (__DEV__ && !hasBackend) console.warn('[amplify] No backend in amplify_outputs.json yet: run `npx ampx sandbox`.');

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

const pushedHeader = {
  headerShown: true,
  headerTintColor: colors.maroon,
  headerStyle: { backgroundColor: colors.background },
  headerShadowVisible: false,
} as const;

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
      <View style={styles.center}>
        <EmptyState
          title="Couldn't load your profile"
          message={profileError ?? 'Check your connection and try again.'}
        />
        <Button title="Try again" icon="refresh" onPress={refresh} style={{ alignSelf: 'center' }} />
        <Button title="Sign out" variant="ghost" onPress={signOut} style={{ alignSelf: 'center' }} />
      </View>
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
        <Stack.Screen name="settings" options={{ ...pushedHeader, title: 'Profile & settings' }} />
        <Stack.Screen name="kit" options={{ ...pushedHeader, title: 'UI kit' }} />
        <Stack.Screen name="recipe/[id]" />
        <Stack.Screen name="recipe/edit" options={{ ...pushedHeader, title: 'New recipe' }} />
        <Stack.Screen name="recipe/import" options={{ ...pushedHeader, title: 'Import a recipe' }} />
        <Stack.Screen name="goal/[id]" options={{ ...pushedHeader, title: 'Goal' }} />
        <Stack.Screen name="goal/edit" options={{ ...pushedHeader, title: 'New goal' }} />
        <Stack.Screen name="r/[code]" options={{ ...pushedHeader, title: 'Shared recipe' }} />
        <Stack.Screen name="reminders" options={{ ...pushedHeader, title: 'Reminders' }} />
        <Stack.Screen name="chat/[id]" options={{ ...pushedHeader, title: 'Supermom' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <ShareIntentProvider>
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={navTheme}>
          <ErrorBoundary>
            <ToastProvider>
              <SessionProvider>
                <StatusBar style="dark" />
                <RootNavigator />
                <NetworkBanner />
              </SessionProvider>
            </ToastProvider>
          </ErrorBoundary>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
    </ShareIntentProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.background },
});
