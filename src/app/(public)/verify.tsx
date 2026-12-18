import { autoSignIn, confirmSignUp, resendSignUpCode } from 'aws-amplify/auth';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { goBack } from '@/components/Page';
import { AuthPage } from '@/components/profile/AuthPage';
import { CodeField } from '@/components/profile/CodeField';
import { Button, Link, Text, toast } from '@/components/ui';
import { authErrorMessage } from '@/lib/auth-errors';

const RESEND_SECONDS = 30;

/** Enter the 6-digit code from the sign-up email. Signs the user in straight after. */
export default function VerifyScreen() {
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function confirm() {
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      const res = await confirmSignUp({ username: email, confirmationCode: code.trim() });
      if (res.nextStep.signUpStep === 'COMPLETE_AUTO_SIGN_IN') {
        try {
          await autoSignIn(); // fires the Hub 'signedIn' event; the router guard takes over
        } catch {
          toast({ message: 'Email confirmed. Please sign in.', kind: 'success' });
          router.replace({ pathname: '/email', params: { mode: 'signin' } });
        }
      } else {
        toast({ message: 'Email confirmed. Please sign in.', kind: 'success' });
        router.replace({ pathname: '/email', params: { mode: 'signin' } });
      }
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      await resendSignUpCode({ username: email });
      setWait(RESEND_SECONDS);
      toast({ message: `New code sent to ${email}.` });
    } catch (err) {
      toast({ message: authErrorMessage(err), kind: 'error' });
    }
  }

  return (
    <AuthPage title={'Check\nyour inbox'} art="envelope" note={`Enter the six digits we sent to ${email || 'your email'}.`}>
      <CodeField value={code} onChange={setCode} error={error} onSubmit={confirm} />
      <View style={{ alignItems: 'center', gap: 4 }}>
        {wait > 0 ? (
          <Text variant="small" color="muted" style={{ paddingVertical: 8 }}>
            Resend in {wait}s
          </Text>
        ) : (
          <Link title="Resend code" onPress={resend} />
        )}
        <Link title="Change email" onPress={goBack} />
      </View>
      <Button title="Verify email" fullWidth loading={busy} onPress={confirm} />
    </AuthPage>
  );
}
