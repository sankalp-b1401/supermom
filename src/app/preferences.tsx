import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { goBack, Mast, Page, TopBar } from '@/components/Page';
import {
  BodyStatsFields,
  bodyChanges,
  CuisineFields,
  cuisineChanges,
  DietFields,
  dietChanges,
  draftFromProfile,
  KitchenFields,
  kitchenChanges,
  type ProfileDraft,
} from '@/components/profile/ProfileFields';
import { Button, Input, Text, toast, type ArtName } from '@/components/ui';
import {
  claimHandle,
  HANDLE_RULE,
  HandleTakenError,
  normaliseHandle,
  updateProfile,
  validHandle,
  type ProfileUpdate,
} from '@/lib/profile';
import { useSession } from '@/providers/SessionProvider';

const SECTIONS = {
  identity: { title: 'Name & handle', art: 'envelope' },
  diet: { title: 'Diet & allergies', art: 'basket' },
  cuisine: { title: 'Cuisines', art: 'handi' },
  kitchen: { title: 'Kitchen', art: 'cooker' },
  body: { title: 'Body stats', art: 'water' },
} as const satisfies Record<string, { title: string; art: ArtName }>;
export type Section = keyof typeof SECTIONS;

/** One part of the profile to edit. Nothing changes until it is saved; Back leaves it as it was. */
export default function PreferencesScreen() {
  const params = useLocalSearchParams<{ section?: Section }>();
  const section: Section = params.section && params.section in SECTIONS ? params.section : 'identity';
  const { profile, setProfile } = useSession();
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [name, setName] = useState(profile?.displayName ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [errors, setErrors] = useState<{ name?: string; handle?: string }>({});
  const [busy, setBusy] = useState(false);
  if (!profile) return null;
  const set = (patch: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const first = profile.displayName?.trim().split(' ')[0];

  async function save() {
    const h = normaliseHandle(handle);
    if (section === 'identity') {
      const e = { name: name.trim() ? undefined : 'Tell us what to call you.', handle: validHandle(h) ? undefined : HANDLE_RULE };
      setErrors(e);
      if (e.name || e.handle) return;
    }
    setBusy(true);
    try {
      let changes: ProfileUpdate;
      if (section === 'identity') {
        await claimHandle(h, name.trim(), profile!.handle);
        changes = { displayName: name.trim(), handle: h };
      } else {
        changes = { diet: dietChanges, cuisine: cuisineChanges, kitchen: kitchenChanges, body: bodyChanges }[section](draft);
      }
      setProfile(await updateProfile(profile!.userId, changes));
      goBack();
      toast({ message: 'Saved', kind: 'success' });
    } catch (err) {
      if (err instanceof HandleTakenError) setErrors({ handle: err.message });
      else toast({ message: (err as Error).message, kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <Page
      panel
      top={<TopBar label="Preferences" />}
      header={
        <Mast
          tone="cream"
          eyebrow={first ? `${first}’s profile` : 'Your profile'}
          title={SECTIONS[section].title}
          art={SECTIONS[section].art}
        />
      }
      footer={<Button title="Save changes" fullWidth loading={busy} onPress={save} />}>
      {section === 'identity' && (
        <>
          <Input label="Your name" value={name} onChangeText={setName} error={errors.name} autoComplete="name" />
          <Input
            label="Handle"
            value={handle ? `@${normaliseHandle(handle)}` : ''}
            onChangeText={(t) => setHandle(normaliseHandle(t))}
            error={errors.handle}
            hint={HANDLE_RULE}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </>
      )}
      {section === 'diet' && <DietFields draft={draft} set={set} />}
      {section === 'cuisine' && <CuisineFields draft={draft} set={set} />}
      {section === 'kitchen' && <KitchenFields draft={draft} set={set} />}
      {section === 'body' && (
        <>
          <Text color="muted">Optional. Used to personalise future goal suggestions.</Text>
          <BodyStatsFields draft={draft} set={set} />
        </>
      )}
    </Page>
  );
}
