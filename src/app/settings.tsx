import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Mascot } from '@/components/Mascot';
import {
  BodyStatsFields,
  bodyChanges,
  CuisineFields,
  cuisineChanges,
  DIETS,
  DietFields,
  dietChanges,
  draftFromProfile,
  KitchenFields,
  kitchenChanges,
  type ProfileDraft,
} from '@/components/profile/ProfileFields';
import { Button, Card, Input, Sheet, Text, toast } from '@/components/ui';
import {
  claimHandle,
  deleteAccountAndData,
  HANDLE_RULE,
  HandleTakenError,
  normaliseHandle,
  updateProfile,
  validHandle,
  type Profile,
  type ProfileUpdate,
} from '@/lib/profile';
import { authErrorMessage } from '@/lib/auth-errors';
import { useSession } from '@/providers/SessionProvider';
import { colors, spacing } from '@/theme/tokens';

type Section = 'identity' | 'diet' | 'cuisine' | 'kitchen' | 'body';

function summary(p: Profile, s: Section): string {
  const list = (xs?: (string | null)[] | null) => (xs ?? []).filter(Boolean).join(', ');
  switch (s) {
    case 'identity':
      return [p.displayName, p.handle && `@${p.handle}`, p.email].filter(Boolean).join(' · ');
    case 'diet': {
      const diet = DIETS.find((d) => d.value === p.diet)?.label;
      const parts = [diet, p.allergies?.length ? `Allergic to ${list(p.allergies)}` : null];
      return parts.filter(Boolean).join(' · ') || 'Not set';
    }
    case 'cuisine':
      return [p.homeCuisine && `Home: ${p.homeCuisine}`, list(p.favouriteCuisines)].filter(Boolean).join(' · ') || 'Not set';
    case 'kitchen': {
      const k = p.kitchen;
      if (!k?.cooktop && !p.householdSize) return 'Not set';
      const tools = [k?.pressureCooker && 'pressure cooker', k?.microwave && 'microwave', k?.oven && 'oven', k?.airFryer && 'air fryer', k?.mixer && 'mixer']
        .filter(Boolean)
        .join(', ');
      const cook = k?.cooktop === 'none' ? 'No cooktop' : k?.cooktop ? `${k.burners ?? 1}× ${k.cooktop}` : null;
      return [cook, tools, p.householdSize && `cooking for ${p.householdSize}`].filter(Boolean).join(' · ');
    }
    case 'body': {
      const b = p.bodyStats;
      return [b?.age && `${b.age} y`, b?.heightCm && `${b.heightCm} cm`, b?.weightKg && `${b.weightKg} kg`].filter(Boolean).join(' · ') || 'Not set (optional)';
    }
  }
}

const TITLES: Record<Section, string> = {
  identity: 'Name & handle',
  diet: 'Diet & allergies',
  cuisine: 'Cuisines',
  kitchen: 'Kitchen',
  body: 'Body stats',
};

function Row({ title, value, onEdit }: { title: string; value: string; onEdit: () => void }) {
  return (
    <Card onPress={onEdit} style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="small" color="muted" numberOfLines={2}>
          {value}
        </Text>
      </View>
      <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
        Edit
      </Text>
    </Card>
  );
}

function EditSheet({ visible, title, onClose, onSave, busy, children }: { visible: boolean; title: string; onClose: () => void; onSave: () => void; busy: boolean; children: ReactNode }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.sm }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      <Button title="Save" fullWidth loading={busy} onPress={onSave} />
    </Sheet>
  );
}

export default function SettingsScreen() {
  const { profile, setProfile, signOut } = useSession();
  const [open, setOpen] = useState<Section | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [name, setName] = useState(profile?.displayName ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [handleError, setHandleError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!profile) return null;
  const set = (patch: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...patch }));

  function edit(s: Section) {
    setDraft(draftFromProfile(profile));
    setName(profile!.displayName ?? '');
    setHandle(profile!.handle ?? '');
    setHandleError(undefined);
    setOpen(s);
  }

  async function save() {
    if (!open) return;
    setBusy(true);
    try {
      let changes: ProfileUpdate;
      if (open === 'identity') {
        const h = normaliseHandle(handle);
        if (!name.trim() || !validHandle(h)) {
          setHandleError(!validHandle(h) ? HANDLE_RULE : undefined);
          if (!name.trim()) toast({ message: 'Name cannot be empty.', kind: 'error' });
          return;
        }
        await claimHandle(h, name.trim(), profile!.handle);
        changes = { displayName: name.trim(), handle: h };
      } else {
        changes =
          open === 'diet' ? dietChanges(draft) : open === 'cuisine' ? cuisineChanges(draft) : open === 'kitchen' ? kitchenChanges(draft) : bodyChanges(draft);
      }
      setProfile(await updateProfile(profile!.userId, changes));
      setOpen(null);
      toast({ message: 'Saved', kind: 'success' });
    } catch (err) {
      if (err instanceof HandleTakenError) setHandleError(err.message);
      else toast({ message: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function doDelete() {
    setBusy(true);
    try {
      await deleteAccountAndData(profile);
      toast({ message: 'Your account and data were deleted.' });
      // deleteUser signs out; the router guard returns to the welcome screen.
    } catch (err) {
      toast({ message: authErrorMessage(err), kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <Mascot size={56} avatar />
        <View style={{ flex: 1 }}>
          <Text variant="heading">{profile.displayName || 'You'}</Text>
          {profile.handle && (
            <Text variant="small" color="muted">
              @{profile.handle}
            </Text>
          )}
        </View>
      </View>

      {profile.onboardingSkipped && (
        <Card tone="cream">
          <Text variant="bodyStrong">Tell me a bit more?</Text>
          <Text variant="small" color="muted">
            Your diet, home cuisine and kitchen help me suggest food you can actually cook.
          </Text>
        </Card>
      )}

      {(['identity', 'diet', 'cuisine', 'kitchen', 'body'] as Section[]).map((s) => (
        <Row key={s} title={TITLES[s]} value={summary(profile, s)} onEdit={() => edit(s)} />
      ))}

      <View style={{ gap: spacing.sm, marginTop: spacing.lg }}>
        <Button title="Sign out" variant="secondary" icon="logout" fullWidth onPress={signOut} />
        {__DEV__ && <Button title="UI kit (dev)" variant="ghost" fullWidth onPress={() => router.push('/kit')} />}
        <Button title="Delete account" variant="ghost" icon="delete" fullWidth onPress={() => setConfirmDelete(true)} />
      </View>

      <EditSheet visible={open !== null} title={open ? TITLES[open] : ''} onClose={() => setOpen(null)} onSave={save} busy={busy}>
        {open === 'identity' && (
          <>
            <Input label="Your name" value={name} onChangeText={setName} />
            <Input
              label="Handle"
              value={handle ? `@${normaliseHandle(handle)}` : ''}
              onChangeText={(t) => setHandle(normaliseHandle(t))}
              error={handleError}
              hint={HANDLE_RULE}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </>
        )}
        {open === 'diet' && <DietFields draft={draft} set={set} />}
        {open === 'cuisine' && <CuisineFields draft={draft} set={set} />}
        {open === 'kitchen' && <KitchenFields draft={draft} set={set} />}
        {open === 'body' && <BodyStatsFields draft={draft} set={set} />}
      </EditSheet>

      <Sheet visible={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete your account?">
        <Text color="muted">
          This permanently deletes your profile, your handle and your sign-in. It cannot be undone.
        </Text>
        <Button title="Delete everything" variant="accent" icon="delete" fullWidth loading={busy} onPress={doDelete} />
        <Button title="Keep my account" variant="ghost" fullWidth onPress={() => setConfirmDelete(false)} />
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxxl, backgroundColor: colors.background },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
});

