import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Dish, DishRow } from '@/components/recipes/Dish';
import { Text } from '@/components/ui';
import { asAddRecipe, asGap, asKitchen, asLogged, asMeal, asNeeds, asRecipe, asSaved, asSplit, asTimeline, type CardState, type ChatCard, type RecipeSuggestion } from '@/lib/agent';
import { formatMinutes } from '@/lib/recipes';
import { colors, radii } from '@/theme/tokens';

import { AddRecipeCard } from './AddRecipeCard';
import { GapCard } from './GapCard';
import { KitchenCard } from './KitchenCard';
import { LoggedCard } from './LoggedCard';
import { MealConfirmCard } from './MealConfirmCard';
import { MealSplitCard } from './MealSplitCard';
import { NeedsCard } from './NeedsCard';
import { TimelineCard } from './TimelineCard';

const openRecipe = (r: RecipeSuggestion) => router.push({ pathname: '/recipe/[id]', params: { id: r.recipeId } });
const facts = (r: RecipeSuggestion, lead?: string) =>
  [lead, formatMinutes(r.totalTimeMin), r.kcal && `${Math.round(r.kcal)} kcal`].filter(Boolean).join(' · ');

/** The cards under one of Supermom's replies. Two dishes stand side by side; types this version doesn't know are skipped. */
export function ChatCards({
  cards,
  locked,
  replaced,
  conversationId,
  newerKitchen,
  onState,
  onDone,
  onContinue,
  onAddMeal,
  answered,
  onGrow,
}: {
  cards: ChatCard[];
  locked: boolean;
  /** "date mealType" of meals proposed again later in the chat, and "date" for each of their days. */
  replaced: Set<string>;
  conversationId: string | null;
  /** Their kitchen was asked about again later in the chat. */
  newerKitchen: boolean;
  onState: (actionId: string, state: CardState) => void;
  /** A card was confirmed with what the cook chose on it. */
  onDone: (cardId: string, data: unknown) => void;
  /** Carries on after the kitchen is confirmed; only for the latest reply. */
  onContinue?: () => void;
  /** Gets them ready to say what else they ate; only for the latest reply. */
  onAddMeal?: () => void;
  /** Questions about a recipe being added that a later message answered: "jobId turn" of the card → the question. */
  answered: Map<string, string>;
  /** A card got longer by itself. */
  onGrow?: () => void;
}) {
  const dishes = cards.flatMap((c) => asRecipe(c) ?? []);
  const pair = dishes.length === 2;
  const out: ReactNode[] = [];
  cards.forEach((c, i) => {
    const recipe = asRecipe(c);
    if (recipe) {
      if (!pair) out.push(<DishRow key={i} title={recipe.title} imageKey={recipe.imageKey} meta={facts(recipe)} onPress={() => openRecipe(recipe)} />);
      else if (recipe === dishes[0] || recipe.recipeId === dishes[0].recipeId)
        out.push(
          <View key={i} style={styles.pair}>
            {dishes.map((d) => (
              <Choice key={d.recipeId} recipe={d} />
            ))}
          </View>,
        );
      return;
    }
    const saved = asSaved(c);
    if (saved)
      return void out.push(
        <DishRow
          key={i}
          title={saved.title}
          imageKey={saved.imageKey}
          meta={facts(saved, 'Draft')}
          label={`Review the draft of ${saved.title}`}
          onPress={() => router.push({ pathname: '/recipe/edit', params: { id: saved.recipeId, from: 'book' } })}
        />,
      );
    const timeline = asTimeline(c);
    if (timeline) return void out.push(<TimelineCard key={i} timeline={timeline} />);
    const gap = asGap(c);
    if (gap)
      return void out.push(
        <GapCard key={i} gap={gap} onOpen={() => router.push({ pathname: '/goal/[id]', params: { id: gap.goalId } })} />,
      );
    const needs = asNeeds(c);
    if (needs && c.actionId) {
      const id = c.actionId;
      return void out.push(
        <NeedsCard
          key={id}
          needs={needs}
          cardId={id}
          conversationId={conversationId}
          state={c.state ?? 'PENDING'}
          locked={locked}
          onAnswered={(data) => onDone(id, data)}
        />,
      );
    }
    const kitchen = asKitchen(c);
    if (kitchen && c.actionId) {
      const id = c.actionId;
      return void out.push(
        <KitchenCard
          key={id}
          check={kitchen}
          cardId={id}
          conversationId={conversationId}
          state={c.state ?? 'PENDING'}
          locked={locked}
          replaced={newerKitchen && c.state !== 'CONFIRMED'}
          onConfirmed={(check) => onDone(id, check)}
          onContinue={onContinue}
        />,
      );
    }
    const add = asAddRecipe(c);
    if (add) return void out.push(<AddRecipeCard key={i} recipe={add} asked={answered.get(`${add.jobId} ${add.turn ?? 0}`)} onChange={onGrow} />);
    const logged = asLogged(c);
    if (logged) return void out.push(<LoggedCard key={i} logged={logged} onAdd={onAddMeal} />);
    const split = asSplit(c);
    if (split && c.actionId) {
      const id = c.actionId;
      return void out.push(
        <MealSplitCard
          key={id}
          split={split}
          actionId={id}
          state={c.state ?? 'PENDING'}
          locked={locked}
          replaced={replaced.has(split.date) && (c.state ?? 'PENDING') === 'PENDING'}
          onState={onState}
          onSplit={(data) => onDone(id, data)}
        />,
      );
    }
    const meal = asMeal(c);
    if (meal && c.actionId)
      out.push(
        <MealConfirmCard
          key={c.actionId}
          meal={meal}
          actionId={c.actionId}
          state={c.state ?? 'PENDING'}
          locked={locked}
          replaced={replaced.has(`${meal.date} ${meal.mealType}`)}
          onState={onState}
        />,
      );
  });
  return out.length ? <View style={{ gap: 14 }}>{out}</View> : null;
}

/** One of two dishes to choose between. */
function Choice({ recipe: r }: { recipe: RecipeSuggestion }) {
  const note = [formatMinutes(r.totalTimeMin), r.proteinG ? `${Math.round(r.proteinG)} g protein` : r.kcal && `${Math.round(r.kcal)} kcal`]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${r.title}, ${note}`}
      onPress={() => openRecipe(r)}
      style={({ pressed }) => [styles.choice, pressed && { opacity: 0.75 }]}>
      <Dish title={r.title} imageKey={r.imageKey} size={124} />
      <Text variant="bodyStrong" align="center" numberOfLines={2} style={{ marginTop: 9 }}>
        {r.title}
      </Text>
      <Text variant="small" color="muted" align="center">
        {note}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 10 },
  choice: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 16,
    paddingHorizontal: 8,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
});
