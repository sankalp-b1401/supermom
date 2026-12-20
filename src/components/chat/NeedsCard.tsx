import { CircleCheck, CircleX } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Chip, Text } from '@/components/ui';
import { AgentError, answerNeeds, type CardState, type Needs } from '@/lib/agent';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

/**
 * PREREQUISITES: what must be ready before cooking starts for the plan to work in time. They answer each one, or all at
 * once; the answers lock the card and go to Supermom, who plans around anything missing.
 */
export function NeedsCard({
  needs,
  cardId,
  conversationId,
  state,
  locked,
  onAnswered,
}: {
  needs: Needs;
  cardId: string;
  conversationId: string | null;
  state: CardState;
  locked: boolean;
  onAnswered: (needs: Needs) => void;
}) {
  const [picked, setPicked] = useState<(boolean | undefined)[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = state === 'CONFIRMED';
  const { items } = needs;
  const answers = items.map((_, i) => (done ? needs.have?.[i] : picked[i]));
  const started = answers.some((a) => a !== undefined);

  const send = async () => {
    if (!conversationId) return;
    const have = answers.map((a) => a ?? true); // nothing touched: "I have everything"
    setBusy(true);
    setError(null);
    try {
      await answerNeeds(cardId, conversationId, have);
      onAnswered({ ...needs, have });
    } catch (e) {
      setError(e instanceof AgentError ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text variant="label" color="maroon">
        Ready before you start?
      </Text>
      {items.map((n, i) => (
        <View key={i} style={styles.row}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{n.need}</Text>
            {!!n.time && (
              <Text variant="small" color="muted">
                Takes {n.time}
              </Text>
            )}
          </View>
          {done ? (
            <View style={styles.answer}>
              {answers[i] ? (
                <CircleCheck size={19} strokeWidth={ICON_STROKE} color={colors.ok} />
              ) : (
                <CircleX size={19} strokeWidth={ICON_STROKE} color={colors.muted} />
              )}
              <Text variant="label" color={answers[i] ? 'ok' : 'muted'}>
                {answers[i] ? 'Yes' : 'No'}
              </Text>
            </View>
          ) : (
            [true, false].map((v) => (
              <Chip
                key={String(v)}
                small
                label={v ? 'Yes' : 'No'}
                accessibilityLabel={`${n.need}: ${v ? 'yes' : 'no'}`}
                selected={answers[i] === v}
                disabled={busy}
                onPress={() => setPicked((p) => items.map((_, k) => (k === i ? v : p[k])))}
              />
            ))
          )}
        </View>
      ))}
      {error && (
        <Text variant="small" color="warn" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {!done && (
        <Button
          title={started ? 'Confirm' : 'I have everything'}
          fullWidth
          disabled={locked || busy || !conversationId || (started && answers.some((a) => a === undefined))}
          loading={busy}
          onPress={() => void send()}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 14, padding: 14, borderRadius: radii.xl, borderWidth: 1.5, borderColor: colors.orange, backgroundColor: colors.cream2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  answer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
