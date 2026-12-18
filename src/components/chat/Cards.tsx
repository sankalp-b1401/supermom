import { ArrowUpRight, Clock, Flame, Trash2, Users } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { RecipeArt } from '@/components/recipes/RecipeArt';
import { Text } from '@/components/ui';
import { caloriesPerServing, formatMinutes, totalTime, type Recipe } from '@/lib/recipes';
import { colors, radii, spacing } from '@/theme/tokens';

import { CHAT, Meta } from './Bubble';

function Facts({ recipe }: { recipe: Recipe }) {
  const time = totalTime(recipe);
  const kcal = caloriesPerServing(recipe);
  return (
    <View style={styles.facts}>
      {!!time && (
        <View style={styles.fact}>
          <Clock size={14} color={colors.muted} />
          <Text variant="small" color="muted">
            {formatMinutes(time)}
          </Text>
        </View>
      )}
      <View style={styles.fact}>
        <Users size={14} color={colors.muted} />
        <Text variant="small" color="muted">
          Serves {recipe.servings}
        </Text>
      </View>
      {!!kcal && (
        <View style={styles.fact}>
          <Flame size={14} color={colors.muted} />
          <Text variant="small" color="muted">
            {kcal} kcal
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * The finished draft as a form in the chat: what was read, then two buttons under the bubble like an interactive
 * message. Review opens the full form (edit, then save there); Save keeps it as it is.
 */
export function RecipeFormCard({
  recipe,
  at,
  locked,
  deleted,
  saving,
  missing = [],
  onReview,
  onSave,
  onDelete,
}: {
  recipe: Recipe;
  at: number;
  locked?: boolean;
  /** Deleted from the chat: the card stays in the history, marked. */
  deleted?: boolean;
  saving?: boolean;
  /** What the cook chose to leave blank ("Amount of paneer"). */
  missing?: string[];
  onReview: () => void;
  onSave: () => void;
  /** "Delete this recipe", shown under the card until it is saved or deleted. */
  onDelete?: () => void;
}) {
  const ings = (recipe.ingredients ?? []).filter(Boolean);
  const steps = (recipe.steps ?? []).filter(Boolean);
  return (
    <>
    <View style={[styles.wrap, deleted && { opacity: 0.6 }]}>
      {!!recipe.imageKey && (
        <View style={{ padding: 3, paddingBottom: 0 }}>
          <RecipeArt title={recipe.title} course={recipe.course} imageKey={recipe.imageKey} height={130} style={styles.art} />
        </View>
      )}
      <View style={styles.body}>
        <View style={styles.formHead}>
          <Text variant="caption" color="orange" style={styles.kicker}>
            {deleted ? 'DELETED DRAFT' : 'RECIPE DRAFT'}
          </Text>
          <Text variant="heading" color="maroonInk">
            {recipe.title}
          </Text>
          <Facts recipe={recipe} />
        </View>
        <Field label={`Ingredients (${ings.length})`}>
          {ings.slice(0, 5).map((l, i) => (
            <Text key={i} variant="small" numberOfLines={1}>
              • {l!.raw}
            </Text>
          ))}
          {ings.length > 5 && (
            <Text variant="small" color="muted">
              + {ings.length - 5} more
            </Text>
          )}
        </Field>
        <Field label={`Steps (${steps.length})`}>
          {steps.slice(0, 2).map((s, i) => (
            <Text key={i} variant="small" numberOfLines={2}>
              {i + 1}. {s!.text}
            </Text>
          ))}
          {steps.length > 2 && (
            <Text variant="small" color="muted">
              + {steps.length - 2} more
            </Text>
          )}
        </Field>
        {missing.length > 0 && (
          <Field label="Left blank">
            <Text variant="small" color="warn">
              {missing.join(', ')}
            </Text>
          </Field>
        )}
        <Meta at={at} from="agent" />
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={locked || saving}
          onPress={onReview}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text variant="bodyStrong" color={locked ? 'muted' : 'maroon'}>
            Review
          </Text>
        </Pressable>
        <View style={styles.vsep} />
        <Pressable
          accessibilityRole="button"
          disabled={locked || saving}
          onPress={onSave}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          {saving ? (
            <ActivityIndicator size="small" color={colors.maroon} />
          ) : (
            <Text variant="bodyStrong" color={locked ? 'muted' : 'maroon'}>
              Save
            </Text>
          )}
        </Pressable>
      </View>
    </View>
    {onDelete && !locked && (
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={onDelete}
        hitSlop={4}
        style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
        <Trash2 size={16} strokeWidth={2} color={colors.warn} />
        <Text variant="bodyStrong" color="warn">
          Delete this recipe
        </Text>
      </Pressable>
    )}
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text variant="caption" color="muted" style={styles.kicker}>
        {label.toUpperCase()}
      </Text>
      {children}
    </View>
  );
}

/** The saved recipe as a card, with a link to its page. */
export function SavedRecipeCard({ recipe, at, onOpen }: { recipe: Recipe; at: number; onOpen: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onOpen} style={styles.wrap}>
      <View style={{ padding: 3 }}>
        <RecipeArt title={recipe.title} course={recipe.course} imageKey={recipe.imageKey} height={130} style={styles.art} />
      </View>
      <View style={[styles.body, { paddingTop: spacing.xs }]}>
        <Text variant="heading" color="maroonInk">
          {recipe.title}
        </Text>
        <Facts recipe={recipe} />
        <Meta at={at} from="agent" />
      </View>
      <View style={[styles.actions, styles.openRow]}>
        <ArrowUpRight size={18} color={colors.maroon} />
        <Text variant="bodyStrong" color="maroon">
          Open recipe
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'flex-start',
    width: '84%',
    marginLeft: 8,
    borderRadius: radii.md,
    backgroundColor: CHAT.agent,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  body: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, gap: spacing.sm },
  formHead: { gap: 2 },
  kicker: { letterSpacing: 0.6 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: 2 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  field: {
    gap: 2,
    padding: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.cream2,
  },
  art: { borderRadius: radii.sm, overflow: 'hidden' },
  actions: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  pressed: { backgroundColor: colors.cream2 },
  vsep: { width: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  delete: {
    alignSelf: 'flex-start',
    marginLeft: 8,
    marginTop: -spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  openRow: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingVertical: 12 },
});
