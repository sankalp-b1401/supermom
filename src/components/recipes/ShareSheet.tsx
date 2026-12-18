import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { Button, Sheet, Text, toast } from '@/components/ui';
import type { Recipe } from '@/lib/recipes';
import { createShare, sendShare } from '@/lib/share';
import { colors, spacing } from '@/theme/tokens';

/** Share a recipe: what the other person gets, notes only if asked, then the phone's own share sheet. */
export function ShareSheet({ recipe, visible, onClose }: { recipe: Recipe; visible: boolean; onClose: () => void }) {
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const hasNotes = !!recipe.notes?.trim();

  const share = async () => {
    setBusy(true);
    try {
      const code = await createShare(recipe.id, hasNotes && notes);
      onClose();
      await sendShare(recipe.title, code);
    } catch (e) {
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Share “${recipe.title}”`}>
      <View style={{ gap: spacing.md }}>
        <Text color="muted">
          They can see the recipe and add a copy to their own book. Your credit stays on it, and changes you make later
          don’t reach their copy.
        </Text>
        {hasNotes && (
          <View style={styles.line}>
            <Text style={{ flex: 1 }}>Include my notes</Text>
            <Switch
              accessibilityLabel="Include my notes"
              value={notes}
              onValueChange={setNotes}
              trackColor={{ true: colors.maroon, false: colors.line }}
              thumbColor={colors.white}
            />
          </View>
        )}
        <Button title="Share link" onPress={share} loading={busy} fullWidth />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
});
