import { ChevronRight, Clock, Dumbbell, Flame } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { RecipeArt } from '@/components/recipes/RecipeArt';
import { Text } from '@/components/ui';
import type { RecipeSuggestion } from '@/lib/agent';
import { formatMinutes } from '@/lib/recipes';
import { colors, radii, spacing } from '@/theme/tokens';

import { cardBox } from './cardStyle';

/**
 * RECIPE_SUGGESTION: one recipe from the cook's book that the reply names. Tap to open it. With a `label`,
 * RECIPE_SAVED: the recipe Supermom just wrote into their book.
 */
export function SuggestionCard({ recipe, label, onOpen }: { recipe: RecipeSuggestion; label?: string; onOpen: () => void }) {
  const time = formatMinutes(recipe.totalTimeMin);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${recipe.title}`}
      onPress={onOpen}
      style={({ pressed }) => [cardBox, styles.card, pressed && styles.pressed]}>
      <RecipeArt
        title={recipe.title}
        course={recipe.course}
        imageKey={recipe.imageKey}
        height={64}
        iconSize={24}
        style={styles.art}
      />
      <View style={styles.body}>
        <Text variant="bodyStrong" color="maroonInk" numberOfLines={2}>
          {recipe.title}
        </Text>
        {label && (
          <Text variant="small" color="orange">
            {label}
          </Text>
        )}
        <View style={styles.facts}>
          {!!time && <Fact icon={<Clock size={13} color={colors.muted} />} text={time} />}
          {!!recipe.kcal && <Fact icon={<Flame size={13} color={colors.muted} />} text={`${recipe.kcal} kcal`} />}
          {!!recipe.proteinG && (
            <Fact icon={<Dumbbell size={13} color={colors.muted} />} text={`${Math.round(recipe.proteinG)} g protein`} />
          )}
        </View>
      </View>
      <ChevronRight size={18} color={colors.muted} />
    </Pressable>
  );
}

function Fact({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={styles.fact}>
      {icon}
      <Text variant="small" color="muted">
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: 6,
    paddingRight: spacing.md,
  },
  pressed: { backgroundColor: colors.cream2 },
  art: { width: 64, borderRadius: radii.sm, overflow: 'hidden' },
  body: { flex: 1, gap: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 2 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
