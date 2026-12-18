import { Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, DeepPanel, Sheet, Text, toast, Toggle } from '@/components/ui';
import { forgetRecipe } from '@/lib/import-sessions';
import { updateRecipe, type Recipe } from '@/lib/recipes';
import { createShare, sendShare } from '@/lib/share';

import { Dish } from './Dish';

/** Share a recipe: what the other person gets, notes only if asked, then the phone's own share sheet. */
export function ShareSheet({ recipe, visible, onClose }: { recipe: Recipe; visible: boolean; onClose: () => void }) {
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const hasNotes = !!recipe.notes?.trim();
  const c = recipe.creator;
  const draft = recipe.status === 'DRAFT';

  const share = async () => {
    setBusy(true);
    try {
      // Only recipes in the book can be shared, so a draft is saved on the way.
      if (draft) {
        await updateRecipe(recipe.id, { status: 'SAVED', missingFields: [] });
        void forgetRecipe(recipe.id); // an unfinished add-recipe chat about it is finished now
      }
      const code = await createShare(recipe.id, hasNotes && notes);
      onClose();
      await sendShare(recipe.title, code);
    } catch (e) {
      if (__DEV__) console.warn('Share failed:', e instanceof Error ? e.message : JSON.stringify(e));
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Share a copy"
      footer={<Button title={draft ? 'Save and share' : 'Share link'} icon={Share2} onPress={share} loading={busy} fullWidth />}>
      <DeepPanel style={{ alignItems: 'center', gap: 12 }}>
        <Dish title={recipe.title} imageKey={recipe.imageKey} size={128} shadow="none" />
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Text variant="sheet" color="white" align="center">
            {recipe.title}
          </Text>
          {c && c.type !== 'SELF' && (
            <Text variant="small" color="cream" align="center">
              From {c.type === 'AI' ? 'Supermom' : `${c.name}’s kitchen`}
            </Text>
          )}
        </View>
      </DeepPanel>
      {hasNotes && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            Include my notes
          </Text>
          <Toggle label="Include my notes" value={notes} onChange={setNotes} />
        </View>
      )}
      {draft && <Text>This is still a draft. Sharing saves it to your book first.</Text>}
      <Text color="muted">Anyone with the link can save a copy. Credit stays. Later edits stay private.</Text>
    </Sheet>
  );
}
