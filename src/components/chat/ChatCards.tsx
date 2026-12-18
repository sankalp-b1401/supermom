import { router } from 'expo-router';

import { asGap, asMeal, asRecipe, asSaved, asTimeline, type CardState, type ChatCard } from '@/lib/agent';

import { GapCard } from './GapCard';
import { MealConfirmCard } from './MealConfirmCard';
import { SuggestionCard } from './SuggestionCard';
import { TimelineCard } from './TimelineCard';

/** The cards under one of Supermom's replies. Types this version doesn't know are skipped. */
export function ChatCards({
  cards,
  locked,
  replaced,
  onState,
}: {
  cards: ChatCard[];
  locked: boolean;
  /** "date mealType" of meals proposed again later in the chat. */
  replaced: Set<string>;
  onState: (actionId: string, state: CardState) => void;
}) {
  return cards.map((c, i) => {
    const recipe = asRecipe(c);
    if (recipe)
      return (
        <SuggestionCard
          key={i}
          recipe={recipe}
          onOpen={() => router.push({ pathname: '/recipe/[id]', params: { id: recipe.recipeId } })}
        />
      );
    const saved = asSaved(c);
    if (saved)
      return (
        <SuggestionCard
          key={i}
          recipe={saved}
          label="Saved as a draft · Tap to review"
          onOpen={() => router.push({ pathname: '/recipe/edit', params: { id: saved.recipeId } })}
        />
      );
    const timeline = asTimeline(c);
    if (timeline) return <TimelineCard key={i} timeline={timeline} />;
    const gap = asGap(c);
    if (gap)
      return (
        <GapCard key={i} gap={gap} onOpen={() => router.push({ pathname: '/goal/[id]', params: { id: gap.goalId } })} />
      );
    const meal = asMeal(c);
    if (meal && c.actionId)
      return (
        <MealConfirmCard
          key={c.actionId}
          meal={meal}
          actionId={c.actionId}
          state={c.state ?? 'PENDING'}
          locked={locked}
          replaced={replaced.has(`${meal.date} ${meal.mealType}`)}
          onState={onState}
        />
      );
    return null;
  });
}
