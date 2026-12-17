import { confirmResetPassword, resetPassword } from 'aws-amplify/auth';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { FormScreen } from '@/components/FormScreen';
import { Button, Input, toast } from '@/components/ui';
import { authErrorMessage, PASSWORD_HINT, validEmail, validPassword } from '@/lib/auth-errors';

/** Two steps: request a reset code, then set a new password with it. */
export default function ForgotScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [step, setStep] = useState<'request' | 'confirm'>('request');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function request() {
    const username = email.trim().toLowerCase();
    if (!validEmail(username)) {
      setErrors({ email: 'Enter a valid email address.' });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await resetPassword({ username });
      setStep('confirm');
      toast({ message: `If an account exists for ${username}, a code is on its way.` });
    } catch (err) {
      toast({ message: authErrorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    const e: Record<string, string> = {};
    if (!/^\d{6}$/.test(code)) e.code = 'Enter the 6-digit code from the email.';
    if (!validPassword(password)) e.password = PASSWORD_HINT;
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await confirmResetPassword({
        username: email.trim().toLowerCase(),
        confirmationCode: code,
        newPassword: password,
      });
      toast({ message: 'Password changed. Sign in with your new password.', kind: 'success' });
      router.replace({ pathname: '/email', params: { mode: 'signin' } });
    } catch (err) {
      toast({ message: authErrorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Reset password' }} />
      {step === 'request' ? (
        <FormScreen
          title="Forgot your password?"
          subtitle="Enter your email and we'll send you a code to set a new one."
          footer={<Button title="Send code" fullWidth loading={busy} onPress={request} />}>
          <Input
            label="Email"
            placeholder="you@example.com"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />
        </FormScreen>
      ) : (
        <FormScreen
          title="Set a new password"
          subtitle={`Enter the code we sent to ${email.trim().toLowerCase()}.`}
          footer={<Button title="Change password" fullWidth loading={busy} onPress={confirm} />}>
          <Input
            label="Code"
            placeholder="123456"
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            error={errors.code}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            maxLength={6}
          />
          <Input
            label="New password"
            value={password}
            onChangeText={setPassword}
            error={errors.password}
            hint={PASSWORD_HINT}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
          />
        </FormScreen>
      )}
    </>
  );
}
