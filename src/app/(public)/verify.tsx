import { autoSignIn, confirmSignUp, resendSignUpCode } from 'aws-amplify/auth';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { FormScreen } from '@/components/FormScreen';
import { Button, Input, toast } from '@/components/ui';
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
    <>
      <Stack.Screen options={{ title: 'Verify email' }} />
      <FormScreen
        title="Check your email"
        subtitle={`We sent a 6-digit code to ${email || 'your email'}. It can take a minute; check spam too.`}
        footer={
          <>
            <Button title="Verify" fullWidth loading={busy} onPress={confirm} />
            <Button
              title={wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
              variant="ghost"
              fullWidth
              disabled={wait > 0}
              onPress={resend}
            />
          </>
        }>
        <Input
          label="Verification code"
          placeholder="123456"
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
          error={error}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
          onSubmitEditing={confirm}
          style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }}
        />
      </FormScreen>
    </>
  );
}
