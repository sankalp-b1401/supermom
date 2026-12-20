import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Dish } from '@/components/recipes/Dish';
import { Card, Skeleton, Text } from '@/components/ui';
import { daysBetween } from '@/lib/goal-progress';
import { num, nutrient, type GoalWithProgress } from '@/lib/goals';
import { nutrientsOf } from '@/lib/meals';
import { loadAllPages, loadFirstPage, totalTime, useRecipeBook, type Recipe } from '@/lib/recipes';
import { useSession } from '@/providers/SessionProvider';
import { suggest, type SuggestDish, type Suggestion } from '@/lib/suggestions';
import { radii, spacing } from '@/theme/tokens';

const texts = (list: readonly (string | null | undefined)[] | null | undefined) => (list ?? []).filter((x): x is string => !!x);

const dishOf = (r: Recipe): SuggestDish => ({
  id: r.id,
  title: r.title,
  draft: r.status === 'DRAFT',
  favourite: !!r.isFavorite,
  course: texts(r.course),
  minutes: totalTime(r),
  facts: nutrientsOf(r.nutrition?.perServing),
  confidence: r.nutrition?.confidence ?? 0,
  dietFlags: texts(r.dietFlags),
  servings: r.servings,
  ingredients: r.ingredients.map((i) => ({ name: i.canonicalName || i.name || i.raw, grams: i.grams ?? null })),
});

/** "vitamin C": lower case, but the letter of a vitamin stays. */
const inSentence = (word: string) => word[0].toLowerCase() + word.slice(1);

/** Dishes from the user's book that help with a nutrition goal (lib/suggestions). Gone once the goal is reached. */
export function GoalSuggestions({ item, all, today }: { item: GoalWithProgress; all: GoalWithProgress[]; today: string }) {
  const { goal, progress: p } = item;
  const book = useRecipeBook();
  const { profile } = useSession();
  const open = goal.kind === 'NUTRIENT' && !!goal.nutrientKey && p.current < goal.target;

  useEffect(() => {
    if (open) void (book.status === 'idle' ? loadFirstPage() : loadAllPages());
    // Once per visit; the book's own store keeps it fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const calories = all.find((i) => i.goal.nutrientKey === 'calories' && i.goal.comparator !== 'AT_LEAST' && (i.goal.period ?? 'DAILY') === 'DAILY');
  const caloriesLeft = calories ? (calories.goal.targetMax || calories.goal.target) - calories.progress.current : null;
  const found = useMemo(
    () =>
      open
        ? suggest(
            {
              nutrientKey: goal.nutrientKey ?? '',
              comparator: goal.comparator ?? 'AT_LEAST',
              target: goal.target,
              targetMax: goal.targetMax,
              current: p.current,
              days: daysBetween(p.windowStart, p.windowEnd) + 1,
              daysLeft: daysBetween(today, p.windowEnd) + 1,
            },
            book.items.map(dishOf),
            { diet: profile?.diet, allergies: texts(profile?.allergies), dislikes: texts(profile?.dislikes), caloriesLeft },
          )
        : [],
    [open, goal, p, today, book.items, profile, caloriesLeft],
  );
  if (!open || book.status === 'error') return null;

  const recipes = found.flatMap((s) => {
    const recipe = book.items.find((r) => r.id === s.id);
    return recipe ? [{ s, recipe }] : [];
  });
  return (
    <View style={{ gap: 14 }}>
      <Text variant="heading">Suggestions for you</Text>
      {recipes.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.row} contentContainerStyle={styles.cards}>
          {recipes.map(({ s, recipe }) => (
            <SuggestionCard key={s.id} s={s} recipe={recipe} item={item} />
          ))}
        </ScrollView>
      ) : book.loadedAll ? (
        <Text color="muted">None of your recipes is a good fit for this goal right now.</Text>
      ) : (
        <Skeleton height={162} radius={radii.xl} />
      )}
    </View>
  );
}

function SuggestionCard({ s, recipe, item }: { s: Suggestion; recipe: Recipe; item: GoalWithProgress }) {
  const { goal, progress: p } = item;
  const unit = goal.unit || nutrient(goal.nutrientKey)?.unit || '';
  const name = nutrient(goal.nutrientKey)?.label ?? goal.title;
  const amount = `${num(s.amount)} ${unit}${goal.nutrientKey === 'calories' ? '' : ` ${inSentence(name)}`}`;
  const left = goal.target - p.current;
  const help =
    goal.comparator === 'AT_MOST' ? `Leaves ${num(left - s.amount)} ${unit}` : `${Math.max(1, Math.min(100, Math.round((s.amount / left) * 100)))}% of what’s left`;
  return (
    <Card
      padded={false}
      style={styles.card}
      accessibilityLabel={`${recipe.title}. ${amount}. ${help}`}
      onPress={() => router.push({ pathname: '/recipe/[id]', params: { id: recipe.id } })}>
      <Dish title={recipe.title} imageKey={recipe.imageKey} size={56} />
      <Text variant="bodyStrong" numberOfLines={2} style={styles.name}>
        {recipe.title}
      </Text>
      <View>
        <Text variant="small" numberOfLines={1}>
          {amount}
        </Text>
        <Text variant="small" color="muted" numberOfLines={1}>
          {help}
        </Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  // Edge to edge, so the cards slide out under the page's margin.
  row: { marginHorizontal: -spacing.gutter },
  cards: { gap: 10, paddingHorizontal: spacing.gutter },
  card: { width: 142, padding: 12, gap: 8 },
  name: { flexGrow: 1 },
});
