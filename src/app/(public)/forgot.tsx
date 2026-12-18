import { confirmResetPassword, resetPassword } from 'aws-amplify/auth';
import { router, useLocalSearchParams } from 'expo-router';
import { LockKeyhole, Mail } from 'lucide-react-native';
import { useState } from 'react';

import { AuthPage } from '@/components/profile/AuthPage';
import { CodeField } from '@/components/profile/CodeField';
import { Button, Input, Link, toast } from '@/components/ui';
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

  if (step === 'request')
    return (
      <AuthPage key="request" title="Find your account" art="envelope" note="We’ll send a reset code to your email.">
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
          onSubmitEditing={request}
        />
        <Button title="Send code" fullWidth loading={busy} onPress={request} style={{ marginTop: 8 }} />
      </AuthPage>
    );
  return (
    <AuthPage
      key="confirm"
      title="New password"
      art="envelope"
      note={`Enter the code sent to ${email.trim().toLowerCase()}.`}
      onBack={() => {
        setErrors({});
        setStep('request');
      }}>
      <CodeField value={code} onChange={setCode} error={errors.code} />
      <Input
        label="New password"
        icon={LockKeyhole}
        placeholder="Enter password"
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        hint={PASSWORD_HINT}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        onSubmitEditing={confirm}
      />
      <Button title="Change password" fullWidth loading={busy} onPress={confirm} style={{ marginTop: 8 }} />
      <Link title="Send a new code" disabled={busy} onPress={request} />
    </AuthPage>
  );
}
