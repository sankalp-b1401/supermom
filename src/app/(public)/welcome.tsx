import { signInWithRedirect } from 'aws-amplify/auth';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleLogo } from '@/components/GoogleLogo';
import { Mascot } from '@/components/Mascot';
import { Button, Text, toast } from '@/components/ui';
import { authErrorMessage } from '@/lib/auth-errors';
import { colors, radii, spacing } from '@/theme/tokens';

function GoogleButton({ onPress, loading }: { onPress: () => void; loading: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [styles.google, (pressed || loading) && { backgroundColor: colors.cream2 }]}>
      <GoogleLogo size={20} />
      <Text variant="bodyStrong">{loading ? 'Opening Google…' : 'Continue with Google'}</Text>
    </Pressable>
  );
}

/** First screen for signed-out users: Google in two taps, or email. */
export default function WelcomeScreen() {
  const [googleLoading, setGoogleLoading] = useState(false);

  async function google() {
    setGoogleLoading(true);
    try {
      await signInWithRedirect({ provider: 'Google' });
      // On success the Hub 'signInWithRedirect' event moves the user on (see SessionProvider).
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name !== 'UserCancelledException') toast({ message: authErrorMessage(err), kind: 'error' });
    } finally {
      setGoogleLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.hero}>
        <Mascot size={150} />
        <Text variant="display" color="maroon" align="center">
          Supermom
        </Text>
        <Text color="muted" align="center" style={{ maxWidth: 300 }}>
          Your family recipes, your meals and your goals, with a kitchen helper who knows you.
        </Text>
      </View>
      <View style={styles.actions}>
        <GoogleButton onPress={google} loading={googleLoading} />
        <Button
          title="Continue with email"
          variant="secondary"
          icon="mail"
          fullWidth
          onPress={() => router.push({ pathname: '/email', params: { mode: 'signup' } })}
        />
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/email', params: { mode: 'signin' } })}
          hitSlop={8}
          style={{ alignSelf: 'center', padding: spacing.sm }}>
          <Text variant="small" color="muted">
            Already have an account?{' '}
            <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
              Sign in
            </Text>
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background, padding: spacing.lg },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  actions: { gap: spacing.sm, paddingBottom: spacing.md },
  google: {
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: '#747775',
    backgroundColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
});
