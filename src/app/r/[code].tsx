import { router, useLocalSearchParams } from 'expo-router';
import { BookPlus } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Page, TopBar } from '@/components/Page';
import { CodeSheet } from '@/components/recipes/CodeSheet';
import { NotesSection, RecipeView } from '@/components/recipes/RecipeView';
import { Button, Link, Recovery, Skeleton, Text, toast } from '@/components/ui';
import type { Recipe } from '@/lib/recipes';
import { acceptShare, getShared, type SharedRecipe } from '@/lib/share';
import { useRecipeLanguage } from '@/lib/translate';
import { colors, radii } from '@/theme/tokens';

/** A shared recipe (supermom://r/<code>): who it's from, the whole recipe, and a button to save a copy. */
export default function SharedRecipeScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const [shared, setShared] = useState<SharedRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [entering, setEntering] = useState(false);
  const [ticked, setTicked] = useState<number[]>([]);

  const load = useCallback(() => {
    getShared(code)
      .then(setShared)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [code]);
  useEffect(load, [load]);
  // The recipe page only reads the fields a snapshot has too.
  const { shown, languages } = useRecipeLanguage((shared?.snapshot ?? null) as Recipe | null, false);

  if (!shared || !shown)
    return (
      <Page top={<TopBar label="Shared recipe" />}>
        {error ? (
          <Recovery
            art="envelope"
            title="Invitation unavailable"
            message={error}
            onRetry={() => {
              setError(null);
              load();
            }}>
            <Link title="Enter another code" onPress={() => setEntering(true)} />
          </Recovery>
        ) : (
          <View style={{ alignItems: 'center', gap: 18 }} accessibilityLabel="Opening the recipe">
            <Skeleton width={248} height={248} radius={124} />
            <Skeleton width="60%" height={30} />
            <Skeleton height={66} radius={18} />
            <Skeleton height={46} />
            <Skeleton height={46} />
          </View>
        )}
        <CodeSheet visible={entering} onClose={() => setEntering(false)} />
      </Page>
    );

  const r = shared.snapshot;
  const { sharer } = shared;
  const by = sharer.handle ? `@${sharer.handle}` : sharer.name;

  const open = (id: string) => router.replace({ pathname: '/recipe/[id]', params: { id } });
  const add = async () => {
    setAdding(true);
    try {
      const { recipeId, alreadySaved } = await acceptShare(shared.code);
      open(recipeId);
      toast(alreadySaved ? 'This one was already in your book.' : { kind: 'success', message: `${r.title} is in your book` });
    } catch (e) {
      setAdding(false);
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <RecipeView
      recipe={shown}
      languages={languages}
      servings={r.servings}
      ticked={ticked}
      onTick={(i) => setTicked((t) => (t.includes(i) ? t.filter((x) => x !== i) : [...t, i]))}
      notes={r.notes ? <NotesSection notes={r.notes} tags={[]} /> : undefined}
      actions={
        <View style={styles.by}>
          <Text variant="small" style={{ fontWeight: '700' }} numberOfLines={1}>
            {shared.mine ? 'Your own invitation' : `Shared by ${by}`}
          </Text>
        </View>
      }
      footer={
        shared.savedRecipeId ? (
          <Button title="Open in my cookbook" onPress={() => open(shared.savedRecipeId!)} fullWidth />
        ) : (
          <Button title="Save to my cookbook" icon={BookPlus} onPress={add} loading={adding} fullWidth />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  by: {
    minHeight: 42,
    maxWidth: '75%',
    justifyContent: 'center',
    paddingHorizontal: 15,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
});
