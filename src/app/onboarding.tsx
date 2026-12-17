import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FormScreen } from '@/components/FormScreen';
import { Mascot } from '@/components/Mascot';
import {
  CuisineFields,
  cuisineChanges,
  DietFields,
  dietChanges,
  draftFromProfile,
  KitchenFields,
  kitchenChanges,
  type ProfileDraft,
} from '@/components/profile/ProfileFields';
import { Button, Input, Text, toast } from '@/components/ui';
import {
  claimHandle,
  deviceTimezone,
  HANDLE_RULE,
  HandleTakenError,
  normaliseHandle,
  updateProfile,
  validHandle,
  type ProfileUpdate,
} from '@/lib/profile';
import { useSession } from '@/providers/SessionProvider';
import { colors, spacing } from '@/theme/tokens';

/**
 * First-run setup. Step 1 (name + handle) is needed for sharing recipes. Steps 2–4 (diet, cuisine,
 * kitchen) are optional: each has "Skip", and "Set up later" skips all of them. Every step saves as
 * soon as it is completed, so quitting half-way keeps what was entered.
 */
const STEPS = [
  { title: "Hi! What should I call you?", subtitle: 'Your handle shows as the creator on recipes you share.' },
  { title: 'Anything I should know about what you eat?', subtitle: 'I will never suggest food you are allergic to.' },
  { title: 'Which food tastes like home?', subtitle: 'I will keep it in mind when you ask for ideas.' },
  { title: 'What does your kitchen have?', subtitle: 'So I only suggest recipes you can actually cook.' },
];

function Dots({ step }: { step: number }) {
  return (
    <View style={styles.dots} accessibilityLabel={`Step ${step + 1} of ${STEPS.length}`}>
      {STEPS.map((_, i) => (
        <View key={i} style={[styles.dot, i <= step && styles.dotOn]} />
      ))}
    </View>
  );
}

export default function OnboardingScreen() {
  const { profile, setProfile } = useSession();
  // Resume on step 2 if name + handle were already saved in an earlier session.
  const [step, setStep] = useState(profile?.handle ? 1 : 0);
  const [name, setName] = useState(profile?.displayName ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [busy, setBusy] = useState(false);

  if (!profile) return null;
  const set = (patch: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save(changes: ProfileUpdate) {
    const p = await updateProfile(profile!.userId, changes);
    setProfile(p); // finishing onboarding flips the router guard to the main tabs
    return p;
  }

  async function saveIdentity() {
    const h = normaliseHandle(handle);
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = 'Tell us what to call you.';
    if (!validHandle(h)) e.handle = HANDLE_RULE;
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await claimHandle(h, name.trim(), profile!.handle);
      await save({ displayName: name.trim(), handle: h, timezone: profile!.timezone ?? deviceTimezone() });
      setStep(1);
    } catch (err) {
      if (err instanceof HandleTakenError) setErrors({ handle: err.message });
      else toast({ message: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  /** Saves this step's answers (unless skipped) and moves on; the last step finishes onboarding. */
  async function next(skip: boolean) {
    const changes: ProfileUpdate = skip
      ? {}
      : step === 1
        ? dietChanges(draft)
        : step === 2
          ? cuisineChanges(draft)
          : kitchenChanges(draft);
    const last = step === STEPS.length - 1;
    setBusy(true);
    try {
      if (last) {
        await save({ ...changes, onboardingComplete: true, onboardingSkipped: skip || undefined });
        toast({ message: `Welcome to Supermom, ${name.split(' ')[0] || 'friend'}!`, kind: 'success' });
      } else {
        if (Object.keys(changes).length) await save(changes);
        setStep(step + 1);
      }
    } catch (err) {
      toast({ message: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function skipAll() {
    setBusy(true);
    try {
      await save({ onboardingComplete: true, onboardingSkipped: true });
      toast({ message: 'No problem. You can tell me more any time in Profile.' });
    } catch (err) {
      toast({ message: (err as Error).message, kind: 'error' });
      setBusy(false);
    }
  }

  const header = (
    <View style={styles.header}>
      <Dots step={step} />
      {step > 0 && (
        <Pressable accessibilityRole="button" onPress={skipAll} disabled={busy} hitSlop={10}>
          <Text variant="small" color="muted" style={{ fontWeight: '600' }}>
            Set up later
          </Text>
        </Pressable>
      )}
    </View>
  );

  const top = (
    <View style={{ gap: spacing.md }}>
      {header}
      <Mascot size={step === 0 ? 96 : 64} pose={step === 0 ? 'default' : 'pointing'} />
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <FormScreen
        top={top}
        title={STEPS[step].title}
        subtitle={STEPS[step].subtitle}
        footer={
          step === 0 ? (
            <Button title="Continue" fullWidth loading={busy} onPress={saveIdentity} />
          ) : (
            <View style={styles.footerRow}>
              <Button title="Back" variant="ghost" disabled={busy} onPress={() => setStep(step - 1)} />
              <View style={{ flex: 1 }} />
              <Button title="Skip" variant="secondary" disabled={busy} onPress={() => next(true)} />
              <Button title={step === STEPS.length - 1 ? 'Finish' : 'Next'} loading={busy} onPress={() => next(false)} />
            </View>
          )
        }>
        {step === 0 && (
          <>
            <Input
              label="Your name"
              placeholder="Aarav"
              value={name}
              onChangeText={setName}
              error={errors.name}
              autoComplete="name"
            />
            <Input
              label="Handle"
              placeholder="@aarav"
              value={handle ? `@${normaliseHandle(handle)}` : ''}
              onChangeText={(t) => setHandle(normaliseHandle(t))}
              error={errors.handle}
              hint={HANDLE_RULE}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </>
        )}
        {step === 1 && <DietFields draft={draft} set={set} />}
        {step === 2 && <CuisineFields draft={draft} set={set} />}
        {step === 3 && <KitchenFields draft={draft} set={set} />}
      </FormScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 24, height: 6, borderRadius: 3, backgroundColor: colors.line },
  dotOn: { backgroundColor: colors.maroon },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
