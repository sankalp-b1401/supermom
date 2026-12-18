import { resendSignUpCode, signIn, signUp } from 'aws-amplify/auth';
import { router, useLocalSearchParams } from 'expo-router';
import { LockKeyhole, Mail } from 'lucide-react-native';
import { useState } from 'react';

import { AuthPage } from '@/components/profile/AuthPage';
import { Button, Input, Link, toast } from '@/components/ui';
import { authErrorMessage, PASSWORD_HINT, validEmail, validPassword } from '@/lib/auth-errors';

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
    <AuthPage
      title={signup ? 'Join Supermom' : 'Welcome back'}
      art={signup ? 'book' : 'handi'}
      note={signup ? 'Start your family recipe book.' : 'Your recipes are right where you left them.'}>
      {signup && (
        <Input
          label="Your name"
          placeholder="Asha"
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
        icon={Mail}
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
        icon={LockKeyhole}
        placeholder="Enter password"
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
        <Link title="Forgot password?" onPress={() => router.push({ pathname: '/forgot', params: { email: email.trim().toLowerCase() } })} />
      )}
      <Button title={signup ? 'Create account' : 'Sign in'} fullWidth loading={busy} onPress={submit} style={{ marginTop: 8 }} />
      <Link
        title={signup ? 'Sign in instead' : 'Create account'}
        onPress={() => {
          setErrors({});
          setMode(signup ? 'signin' : 'signup');
        }}
      />
    </AuthPage>
  );
}
