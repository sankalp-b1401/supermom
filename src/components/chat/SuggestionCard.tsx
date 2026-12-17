import { ChevronRight, Clock, Dumbbell, Flame } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { RecipeArt } from '@/components/recipes/RecipeArt';
import { Text } from '@/components/ui';
import type { RecipeSuggestion } from '@/lib/agent';
import { formatMinutes } from '@/lib/recipes';
import { colors, radii, spacing } from '@/theme/tokens';

import { CHAT } from './Bubble';

/** RECIPE_SUGGESTION: one recipe from the cook's book that the reply names. Tap to open it. */
export function SuggestionCard({ recipe, onOpen }: { recipe: RecipeSuggestion; onOpen: () => void }) {
  const time = formatMinutes(recipe.totalTimeMin);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${recipe.title}`}
      onPress={onOpen}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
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
    alignSelf: 'flex-start',
    width: '84%',
    marginLeft: 8,
    marginTop: 3,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: 6,
    paddingRight: spacing.md,
    borderRadius: radii.md,
    backgroundColor: CHAT.agent,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  pressed: { backgroundColor: colors.cream2 },
  art: { width: 64, borderRadius: radii.sm, overflow: 'hidden' },
  body: { flex: 1, gap: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 2 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
