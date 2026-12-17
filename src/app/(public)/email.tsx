import { resendSignUpCode, signIn, signUp } from 'aws-amplify/auth';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { Button, Input, Text, toast } from '@/components/ui';
import { authErrorMessage, PASSWORD_HINT, validEmail, validPassword } from '@/lib/auth-errors';
import { spacing } from '@/theme/tokens';

type Mode = 'signin' | 'signup';

/** Email sign-in and sign-up on one screen, toggled by `mode`. */
export default function EmailScreen() {
  const params = useLocalSearchParams<{ mode?: Mode }>();
  const [mode, setMode] = useState<Mode>(params.mode === 'signin' ? 'signin' : 'signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  function validate() {
    const e: Record<string, string> = {};
    if (signup && !name.trim()) e.name = 'Tell us what to call you.';
    if (!validEmail(email)) e.email = 'Enter a valid email address.';
    if (signup ? !validPassword(password) : !password) e.password = signup ? PASSWORD_HINT : 'Enter your password.';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit() {
    if (!validate()) return;
    const username = email.trim().toLowerCase();
    setBusy(true);
    try {
      if (signup) {
        const res = await signUp({
          username,
          password,
          options: { userAttributes: { email: username, name: name.trim() }, autoSignIn: true },
        });
        if (res.nextStep.signUpStep === 'CONFIRM_SIGN_UP') {
          router.push({ pathname: '/verify', params: { email: username } });
        }
        // 'COMPLETE_AUTO_SIGN_IN' / 'DONE' are handled by the Hub listener.
      } else {
        const res = await signIn({ username, password });
        if (res.nextStep.signInStep === 'CONFIRM_SIGN_UP') {
          await resendSignUpCode({ username });
          toast({ message: 'Verify your email first. We sent you a new code.' });
          router.push({ pathname: '/verify', params: { email: username } });
        } else if (res.nextStep.signInStep === 'RESET_PASSWORD') {
          router.push({ pathname: '/forgot', params: { email: username } });
        }
        // 'DONE': SessionProvider hears 'signedIn' and the router guard switches screens.
      }
    } catch (err) {
      const msg = authErrorMessage(err);
      if ((err as { name?: string }).name === 'InvalidPasswordException') setErrors({ password: msg });
      else toast({ message: msg, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: signup ? 'Create account' : 'Sign in' }} />
      <FormScreen
        title={signup ? 'Create your account' : 'Welcome back'}
        subtitle={signup ? "We'll email you a 6-digit code to confirm it's you." : 'Sign in with your email.'}
        footer={
          <Button title={signup ? 'Create account' : 'Sign in'} fullWidth loading={busy} onPress={submit} />
        }>
        {signup && (
          <Input
            label="Your name"
            placeholder="Aarav"
            value={name}
            onChangeText={setName}
            error={errors.name}
            autoComplete="name"
            textContentType="name"
            returnKeyType="next"
          />
        )}
        <Input
          label="Email"
          placeholder="you@example.com"
          value={email}
          onChangeText={setEmail}
          error={errors.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <Input
          label="Password"
          placeholder={signup ? 'Create a password' : 'Your password'}
          value={password}
          onChangeText={setPassword}
          error={errors.password}
          hint={signup ? PASSWORD_HINT : undefined}
          secureTextEntry
          autoCapitalize="none"
          autoComplete={signup ? 'new-password' : 'current-password'}
          textContentType={signup ? 'newPassword' : 'password'}
          onSubmitEditing={submit}
        />
        {!signup && (
          <Pressable
            onPress={() => router.push({ pathname: '/forgot', params: { email: email.trim().toLowerCase() } })}
            hitSlop={8}
            style={{ alignSelf: 'flex-end' }}>
            <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
              Forgot password?
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setErrors({});
            setMode(signup ? 'signin' : 'signup');
          }}
          hitSlop={8}
          style={{ alignSelf: 'center', paddingTop: spacing.md }}>
          <Text variant="small" color="muted">
            {signup ? 'Already have an account? ' : 'New to Supermom? '}
            <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
              {signup ? 'Sign in' : 'Create an account'}
            </Text>
          </Text>
        </Pressable>
      </FormScreen>
    </>
  );
}
