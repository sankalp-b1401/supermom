import { ArrowRight, CircleCheck, CircleSlash } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { draftFromProfile, KitchenFields } from '@/components/profile/ProfileFields';
import { Button, Link, Text } from '@/components/ui';
import { AgentError, confirmKitchen, type CardState, type KitchenCheck } from '@/lib/agent';
import type { Profile } from '@/lib/profile';
import { useSession } from '@/providers/SessionProvider';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

/**
 * KITCHEN_CHECK: the parts of the cook's kitchen a plan depends on, with the same controls as their kitchen page. Confirm
 * saves them to the profile and locks the card for good; Supermom never changes them herself.
 */
export function KitchenCard({
  check,
  cardId,
  conversationId,
  state,
  locked,
  replaced,
  onConfirmed,
  onContinue,
}: {
  check: KitchenCheck;
  cardId: string;
  conversationId: string | null;
  state: CardState;
  locked: boolean;
  /** A newer kitchen card further down took over. */
  replaced: boolean;
  onConfirmed: (check: KitchenCheck) => void;
  /** Carries on with the plan; only while this is the latest reply. */
  onContinue?: () => void;
}) {
  const { profile, setProfile } = useSession();
  const [edits, setEdits] = useState<Partial<ReturnType<typeof draftFromProfile>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = { ...draftFromProfile(profile), ...edits };
  if (draft.cooktop !== 'none' && draft.burners < 1) draft.burners = 1;

  const confirm = async () => {
    if (!conversationId) return;
    setBusy(true);
    setError(null);
    try {
      const picked = Object.fromEntries(check.ask.map((f) => [f, draft[f]])) as KitchenCheck['kitchen'];
      const kitchen = await confirmKitchen(cardId, conversationId, picked);
      if (profile) setProfile({ ...profile, kitchen: { ...profile.kitchen, ...kitchen } } as Profile);
      onConfirmed({ ...check, kitchen: picked });
    } catch (e) {
      setError(e instanceof AgentError ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'CONFIRMED' || replaced) {
    const done = state === 'CONFIRMED';
    const Icon = done ? CircleCheck : CircleSlash;
    return (
      <View style={[styles.card, { gap: 10 }]}>
        <View style={styles.row}>
          <Icon size={19} strokeWidth={ICON_STROKE} color={done ? colors.ok : colors.muted} />
          <Text variant="label" color={done ? 'ok' : 'muted'} style={{ flex: 1 }}>
            {done ? 'Kitchen confirmed' : 'Replaced by a newer card'}
          </Text>
          {done && onContinue && <Link title="Continue" iconAfter={ArrowRight} onPress={onContinue} />}
        </View>
        {done && <Text color="muted">{summary(check)}</Text>}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <Text variant="label" color="maroon">Check your kitchen</Text>
      <KitchenFields draft={draft} set={(patch) => !busy && setEdits((e) => ({ ...e, ...patch }))} only={check.ask} />
      {error && (
        <Text variant="small" color="warn" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <Button title="Confirm" fullWidth disabled={locked || busy || !conversationId} loading={busy} onPress={() => void confirm()} />
      <Text variant="caption" color="muted" align="center">
        Also updates the kitchen in your profile
      </Text>
    </View>
  );
}

const NAMES = { pressureCooker: 'pressure cooker', microwave: 'microwave', oven: 'oven', airFryer: 'air fryer', mixer: 'mixer grinder' } as const;

/** "2 gas burners · Pressure cooker · No oven" */
function summary({ ask, kitchen: k }: KitchenCheck) {
  const out: string[] = [];
  if (k.cooktop === 'none') out.push('No cooktop');
  else if (k.burners) out.push(`${k.burners}${k.cooktop ? ` ${k.cooktop}` : ''} burner${k.burners === 1 ? '' : 's'}`);
  for (const f of ask)
    if (f !== 'cooktop' && f !== 'burners') out.push(k[f] ? NAMES[f][0].toUpperCase() + NAMES[f].slice(1) : `No ${NAMES[f]}`);
  return out.join(' · ');
}

const styles = StyleSheet.create({
  card: { gap: 14, padding: 14, borderRadius: radii.xl, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.cream2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
