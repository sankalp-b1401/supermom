import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RecipeArt } from '@/components/recipes/RecipeArt';
import { Button, EmptyState, Text, toast } from '@/components/ui';
import { attribution, caloriesPerServing, formatMinutes, totalTime, type Recipe } from '@/lib/recipes';
import { acceptShare, getShared, type SharedRecipe } from '@/lib/share';
import { colors, radii, spacing } from '@/theme/tokens';

/** A shared recipe (supermom://r/<code>): who it's from, the whole recipe, and a button to add a copy to the book. */
export default function SharedRecipeScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const insets = useSafeAreaInsets();
  const [shared, setShared] = useState<SharedRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    getShared(code)
      .then(setShared)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [code]);
  useEffect(load, [load]);

  if (!shared) {
    return (
      <View style={styles.center}>
        {error ? (
          <EmptyState
            title="Can't open this recipe"
            message={error}
            actionLabel="Try again"
            onAction={() => {
              setError(null);
              load();
            }}
          />
        ) : (
          <ActivityIndicator color={colors.maroon} />
        )}
      </View>
    );
  }

  const r = shared.snapshot;
  // The recipe helpers only read the fields a snapshot has too.
  const recipe = { ...r, creator: shared.creator, sharedBy: shared.sharer } as unknown as Recipe;
  const credit = attribution(recipe);
  const kcal = caloriesPerServing(recipe);
  const info = [formatMinutes(totalTime(recipe)), `Serves ${r.servings}`, kcal ? `${Math.round(kcal)} kcal` : null];
  const ingredients = (r.ingredients ?? []).filter((i) => !!i);
  const steps = (r.steps ?? []).filter((s) => !!s).sort((a, b) => a.order - b.order);

  const open = (id: string) => router.replace({ pathname: '/recipe/[id]', params: { id } });
  const add = async () => {
    setAdding(true);
    try {
      const { recipeId, alreadySaved } = await acceptShare(shared.code);
      open(recipeId);
      toast(alreadySaved ? 'This one was already in your book.' : `“${r.title}” is in your book.`);
    } catch (e) {
      setAdding(false);
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <RecipeArt title={r.title} course={r.course} imageKey={r.imageKey} height={200} iconSize={56} />
        <View style={styles.body}>
          <View style={{ gap: spacing.xs }}>
            <Text variant="title" color="maroonInk">
              {r.title}
            </Text>
            <Text variant="small" color="orange" style={{ fontWeight: '600' }}>
              {shared.mine ? 'Your own recipe, as others see it' : credit}
            </Text>
            <Text variant="small" color="muted">
              {info.filter(Boolean).join(' · ')}
            </Text>
          </View>
          {!!r.description && <Text>{r.description}</Text>}
          <Section title="Ingredients">
            {ingredients.map((i, n) => (
              <View key={n} style={styles.row}>
                <View style={styles.dot} />
                <Text style={{ flex: 1 }}>{i.raw}</Text>
              </View>
            ))}
          </Section>
          <Section title="Steps">
            {steps.map((s, n) => (
              <View key={n} style={styles.row}>
                <Text variant="bodyStrong" color="maroon" style={styles.number}>
                  {n + 1}
                </Text>
                <Text style={{ flex: 1 }}>{s.text}</Text>
              </View>
            ))}
          </Section>
          {!!r.notes && (
            <Section title={`Notes from ${shared.sharer.name}`}>
              <Text>{r.notes}</Text>
            </Section>
          )}
        </View>
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        {shared.savedRecipeId ? (
          <Button title="Open in my book" onPress={() => open(shared.savedRecipeId!)} fullWidth />
        ) : (
          <Button title="Add to my recipe book" onPress={add} loading={adding} fullWidth />
        )}
      </View>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="heading" color="maroonInk">
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', backgroundColor: colors.background },
  body: {
    marginTop: -radii.xl,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    backgroundColor: colors.background,
    padding: spacing.lg,
    gap: spacing.xl,
  },
  row: { flexDirection: 'row', gap: spacing.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.orange, marginTop: 8 },
  number: { width: 20 },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
  },
});
