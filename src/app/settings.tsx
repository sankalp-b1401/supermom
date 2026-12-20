import { router } from 'expo-router';
import { LogOut } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Section } from '@/app/preferences';
import { Page, TopBar } from '@/components/Page';
import { DIETS } from '@/components/profile/ProfileFields';
import { Art, Avatar, Button, ClothPanel, Confirm, Link, Notice, Text, toast, type ArtName } from '@/components/ui';
import { authErrorMessage } from '@/lib/auth-errors';
import { deleteAccountAndData, type Profile } from '@/lib/profile';
import { useSession } from '@/providers/SessionProvider';
import { colors, radii } from '@/theme/tokens';

const TILES: { section: Section; title: string; art: ArtName; summary: (p: Profile) => (string | number | null | undefined | false)[] }[] = [
  {
    section: 'diet',
    title: 'Diet & allergies',
    art: 'basket',
    summary: (p) => [DIETS.find((d) => d.value === p.diet)?.label, (p.allergies ?? []).filter(Boolean).join(', ')],
  },
  {
    section: 'cuisine',
    title: 'Cuisines',
    art: 'handi',
    summary: (p) => {
      const others = (p.favouriteCuisines ?? []).filter(Boolean);
      const [first, ...home] = (p.homeCuisine ?? '').split(', ').filter(Boolean);
      const more = home.length + others.length;
      if (!first) return [others.join(', ')];
      return [more ? `${first} + ${more}` : first];
    },
  },
  {
    section: 'kitchen',
    title: 'Kitchen',
    art: 'cooker',
    summary: ({ kitchen: k, householdSize }) => {
      if (k?.cooktop === 'none') return ['No cooktop'];
      const burners = k?.burners ?? 1;
      if (k?.cooktop) return [k.cooktop[0].toUpperCase() + k.cooktop.slice(1), `${burners} burner${burners === 1 ? '' : 's'}`];
      return [householdSize && `Cooking for ${householdSize}`];
    },
  },
  {
    section: 'body',
    title: 'Body stats',
    art: 'water',
    summary: ({ bodyStats: b }) => [b?.age && `${b.age} y`, b?.heightCm && `${b.heightCm} cm`, b?.weightKg && `${b.weightKg} kg`],
  },
];

const edit = (section: Section) => router.push({ pathname: '/preferences', params: { section } });

/** Who you are and how your kitchen works: each part opens its own page to edit. */
export default function SettingsScreen() {
  const { profile, signOut } = useSession();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!profile) return null;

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
    <Page top={<TopBar label="Profile" />}>
      <ClothPanel style={styles.identity}>
        <Avatar dark size={62} name={profile.displayName} />
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Text variant="title" align="center" accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6}>
            {profile.displayName || 'You'}
          </Text>
          {profile.handle && (
            <Text variant="small" color="muted">
              @{profile.handle}
            </Text>
          )}
        </View>
        <Link title="Edit profile" onPress={() => edit('identity')} />
      </ClothPanel>

      {profile.onboardingSkipped && <Notice>Your diet, home cuisine and kitchen help me suggest food you can cook.</Notice>}

      <Text variant="heading" accessibilityRole="header">
        Your kitchen
      </Text>
      <View style={styles.tiles}>
        {TILES.map((t) => {
          const summary = t.summary(profile).filter(Boolean).join(' · ') || 'Not set';
          return (
            <Pressable
              key={t.section}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}: ${summary}`}
              onPress={() => edit(t.section)}
              style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.cream }]}>
              <Art name={t.art} size={68} style={{ alignSelf: 'center', marginBottom: 6 }} />
              <Text variant="dish">{t.title}</Text>
              <Text variant="small" color="muted" numberOfLines={2}>
                {summary}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.end}>
        <Link title="Delete account" color="danger" onPress={() => setConfirmDelete(true)} />
        <Button title="Sign out" variant="secondary" icon={LogOut} fullWidth onPress={signOut} />
      </View>

      <Confirm
        visible={confirmDelete}
        title="Delete account?"
        message="Your profile, handle and sign-in will be permanently deleted."
        keep="Keep account"
        action="Delete account"
        busy={busy}
        onKeep={() => setConfirmDelete(false)}
        onConfirm={doDelete}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  identity: { borderRadius: 24, padding: 18, alignItems: 'center', gap: 10 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    gap: 4,
    padding: 14,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
  end: { gap: 8, paddingTop: 6 },
});
