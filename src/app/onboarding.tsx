import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';

import { Mast, Page, Pair, TopBar } from '@/components/Page';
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
import { Button, Input, Link, Meter, Text, toast, type ArtName } from '@/components/ui';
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
 * kitchen) are optional: each has "Skip", and "Finish later" skips all of them. Every step saves as
 * soon as it is completed, so quitting half-way keeps what was entered.
 */
const STEPS: { title: string; subtitle: string; art: ArtName }[] = [
  { title: 'What should\nI call you?', subtitle: 'Your handle credits you on shared recipes.', art: 'envelope' },
  { title: 'What do\nyou eat?', subtitle: 'Check ingredients for allergens before cooking.', art: 'basket' },
  { title: 'What feels\nlike home?', subtitle: 'Choose your home cuisines and any favourites.', art: 'bowls' },
  { title: 'How do\nyou cook?', subtitle: 'I’ll plan around your kitchen and household.', art: 'cooker' },
];

export default function OnboardingScreen() {
  const { profile, setProfile, signOut } = useSession();
  // Resume on step 2 if name + handle were already saved in an earlier session.
  const [step, setStep] = useState(profile?.handle ? 1 : 0);
  const [name, setName] = useState(profile?.displayName ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [busy, setBusy] = useState(false);

  // The phone's Back button goes to the step before.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 0) return false;
      setStep(step - 1);
      return true;
    });
    return () => sub.remove();
  }, [step]);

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
        if (Object.keys(changes).length) {
          await save(changes);
          if (changes.allergies) set({ allergies: changes.allergies as string[], otherAllergy: '' });
        }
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

  const at = STEPS[step];
  const last = step === STEPS.length - 1;
  return (
    <Page
      key={step}
      panel
      top={
        <TopBar
          label="Make it yours"
          onBack={step ? () => setStep(step - 1) : null}
          right={step ? <Link title="Finish later" disabled={busy} onPress={skipAll} /> : <Link title="Sign out" onPress={signOut} />}
        />
      }
      header={
        <View style={{ backgroundColor: colors.cream }}>
          <Mast tone="cream" eyebrow={`0${step + 1} / 0${STEPS.length}`} title={at.title} art={at.art} />
          <View style={{ paddingHorizontal: spacing.gutter, paddingBottom: 17 }}>
            <Meter progress={(step + 1) / STEPS.length} label={`Step ${step + 1} of ${STEPS.length}`} />
          </View>
        </View>
      }
      footer={
        step === 0 ? (
          <Button title="Continue" fullWidth loading={busy} onPress={saveIdentity} />
        ) : (
          <Pair>
            <Button title="Skip" variant="secondary" grow disabled={busy} onPress={() => next(true)} />
            <Button title={last ? 'Finish' : 'Continue'} grow loading={busy} onPress={() => next(false)} />
          </Pair>
        )
      }>
      <Text color="muted">{at.subtitle}</Text>
      {step === 0 && (
        <>
          <Input label="Your name" placeholder="Asha" value={name} onChangeText={setName} error={errors.name} autoComplete="name" />
          <Input
            label="Handle"
            placeholder="@asha_cooks"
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
    </Page>
  );
}
