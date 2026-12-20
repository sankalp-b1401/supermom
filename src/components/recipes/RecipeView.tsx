import { ArrowLeft, Leaf, PencilLine } from 'lucide-react-native';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FOOTER_SHADOW, goBack } from '@/components/Page';
import { Chip, Chips, Gingham, Link, RoundButton, Stepper, Text, toast, useToastAbove } from '@/components/ui';
import { isMadePicture } from '@/lib/recipe-photos';
import { caloriesPerServing, formatMinutes, totalTime, type NutritionFacts, type Recipe, type RecipeStep } from '@/lib/recipes';
import { colors, ICON_STROKE, radii, spacing } from '@/theme/tokens';

import { Checklist } from './Checklist';
import { stepMeta } from './CookMode';
import { Dish } from './Dish';
import { LanguageMenu } from './LanguageMenu';

const BAR = 60; // the cloth's top strip with the round buttons
const CLOTH = 268;
const MIN_SERVINGS = 1;
const MAX_SERVINGS = 20;

/** Everything a recipe page shows; a shared recipe has no id or photo key of its own. */
export type ViewedRecipe = Pick<
  Recipe,
  'title' | 'servings' | 'ingredients' | 'steps' | 'nutrition' | 'description' | 'cuisine' | 'course' | 'totalTimeMin' | 'prepTimeMin' | 'cookTimeMin' | 'source' | 'tags'
> & { imageKey?: string | null; notes?: string | null };

export const orderedSteps = (r: Pick<Recipe, 'steps'>) =>
  ([...(r.steps ?? [])].filter(Boolean) as RecipeStep[]).sort((a, b) => a.order - b.order);

/** Nutrition as on food packaging: a ruled box, one row per nutrient, per serving and for all servings. */
function NutritionLabel({ recipe, servings }: { recipe: ViewedRecipe; servings: number }) {
  const per: Partial<NutritionFacts> = recipe.nutrition?.perServing ?? {};
  const missing = (recipe.nutrition?.unmatched ?? []).filter(Boolean);
  const rows: { label: string; key: keyof NutritionFacts; unit: string; sub?: boolean }[] = [
    { label: 'Energy', key: 'calories', unit: 'kcal' },
    { label: 'Protein', key: 'proteinG', unit: 'g' },
    { label: 'Carbohydrate', key: 'carbsG', unit: 'g' },
    { label: 'of which sugars', key: 'sugarG', unit: 'g', sub: true },
    { label: 'Total fat', key: 'fatG', unit: 'g' },
    { label: 'Dietary fibre', key: 'fiberG', unit: 'g' },
    { label: 'Sodium', key: 'sodiumMg', unit: 'mg' },
  ];
  const fmt = (v: unknown, unit: string, factor = 1) => {
    if (typeof v !== 'number') return '–';
    const n = v * factor;
    return `${(unit !== 'g' || n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-IN')} ${unit}`;
  };
  const row = (cells: [string, string, string], strong: boolean, sub = false) => (
    <View style={styles.labelRow} accessible>
      {cells.map((c, i) => (
        <Text
          key={i}
          variant="small"
          align={i ? 'right' : undefined}
          style={[{ flex: i ? 1 : 1.4, fontSize: 14 }, strong && { fontWeight: '700' }, sub && i === 0 && { paddingLeft: spacing.md }]}>
          {c}
        </Text>
      ))}
    </View>
  );
  return (
    <View style={styles.label}>
      <Text variant="heading" accessibilityRole="header">
        Nutrition information
      </Text>
      <Text variant="small" color="muted">
        Approximate values
      </Text>
      <View style={styles.thickRule} />
      {row(['Nutrient', 'Per serving', `${servings} ${servings === 1 ? 'serving' : 'servings'}`], true)}
      {rows.map((r, i) => (
        <View key={r.key}>
          <View style={i === 1 ? styles.midRule : styles.thinRule} />
          {row([r.label, fmt(per[r.key], r.unit), fmt(per[r.key], r.unit, servings)], i === 0, r.sub)}
        </View>
      ))}
      {(!recipe.nutrition?.perServing || missing.length > 0) && (
        <Text variant="small" color="muted" style={{ marginTop: 6 }}>
          {recipe.nutrition?.perServing
            ? `Not counted: ${missing.join(', ')}.`
            : "The ingredients haven't been worked out yet."}
        </Text>
      )}
    </View>
  );
}

/**
 * A recipe page: the dish on its tablecloth, credit, facts, then ingredients, steps, nutrition and notes down one page. The user's own recipe and one
 * shared with them both use it; the buttons over the cloth and at the bottom are the caller's.
 */
export function RecipeView({
  recipe,
  credit,
  actions,
  footer,
  fresh = [],
  languages,
  servings,
  onServings,
  ticked,
  onTick,
  notes,
  notesAction,
}: {
  recipe: ViewedRecipe;
  /** Who it is from; the meal and cuisine follow it. */
  credit?: string | null;
  actions?: ReactNode;
  footer: ReactNode;
  /** In-season produce it uses. */
  fresh?: string[];
  /** The language button, first among the actions: what the ingredients and steps are shown in. */
  languages?: ComponentProps<typeof LanguageMenu> | null;
  servings: number;
  /** Left out, the servings can't be changed. */
  onServings?: (n: number) => void;
  ticked: number[];
  onTick: (i: number) => void;
  /** The Notes section; left out, there is none. */
  notes?: ReactNode;
  /** Beside its heading. */
  notesAction?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  useToastAbove(footerHeight);
  const bar = insets.top + BAR;
  const steps = orderedSteps(recipe);
  const time = formatMinutes(totalTime(recipe));
  const kcal = caloriesPerServing(recipe);
  const facts = [
    { value: time ?? '–', label: 'Total time' },
    { value: String(servings), label: servings === 1 ? 'Serving' : 'Servings' },
    { value: kcal == null ? '–' : String(Math.round(kcal)), label: 'kcal each' },
  ];
  const kind = [recipe.course?.find(Boolean), recipe.cuisine].filter(Boolean).join(' · ');
  const url = recipe.source?.url;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.bar, { height: bar, paddingTop: insets.top }]}>
        <Gingham />
        <RoundButton icon={ArrowLeft} label="Back" onPress={goBack} />
        <View style={{ flex: 1 }} />
        {languages && <LanguageMenu {...languages} />}
        {actions}
      </View>
      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 }}>
        <View style={styles.hero}>
          <View style={styles.cloth}>
            <Gingham from={bar} />
          </View>
          <Dish title={recipe.title} imageKey={recipe.imageKey} size={248} shadow="hero" style={{ marginBottom: 14 }} />
          {isMadePicture(recipe.imageKey) && (
            <Text variant="small" color="muted" align="center">
              Picture made by AI
            </Text>
          )}
          {!!(credit || kind) && (
            <Text variant="eyebrow" align="center">
              {[credit, kind].filter(Boolean).join(' / ')}
            </Text>
          )}
          <Text variant="title" align="center" accessibilityRole="header" style={{ marginTop: 4 }}>
            {recipe.title}
          </Text>
          {!!recipe.description && (
            <Text color="muted" align="center">
              {recipe.description}
            </Text>
          )}
          {!!url && (
            <Link
              title={recipe.source?.type === 'YOUTUBE' ? 'Watch the original video' : 'View the original recipe'}
              onPress={() => Linking.openURL(url).catch(() => toast('Couldn’t open the link.'))}
            />
          )}
          {fresh.length > 0 && (
            <View style={styles.season}>
              <Leaf size={15} strokeWidth={ICON_STROKE} color={colors.ok} />
              <Text variant="small" color="ok" style={{ flexShrink: 1 }}>
                In season now: {fresh.slice(0, 3).join(', ').toLowerCase()}
              </Text>
            </View>
          )}
          <View style={styles.facts}>
            {facts.map((f, i) => (
              <View key={f.label} style={[styles.fact, i > 0 && styles.factLine]} accessible>
                <Text variant="bodyStrong" align="center" color="burgundy" style={{ fontSize: 17 }} numberOfLines={1} adjustsFontSizeToFit>
                  {f.value}
                </Text>
                <Text variant="caption" align="center" color="muted">
                  {f.label}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <Section
          title="Ingredients"
          right={
            onServings && (
              <Stepper
                label="servings"
                value={String(servings)}
                minusDisabled={servings <= MIN_SERVINGS}
                plusDisabled={servings >= MAX_SERVINGS}
                onMinus={() => onServings(servings - 1)}
                onPlus={() => onServings(servings + 1)}
              />
            )
          }>
          <Checklist lines={recipe.ingredients ?? []} factor={servings / recipe.servings} ticked={ticked} onTick={onTick} />
        </Section>
        <Section title="Steps">
          {steps.length ? (
            steps.map((s, i) => {
              const meta = stepMeta(s);
              return (
                <View key={i} style={styles.step}>
                  <View style={styles.index}>
                    <Text variant="bodyStrong" color="white" style={{ fontSize: 14 }}>
                      {i + 1}
                    </Text>
                  </View>
                  <View style={{ flex: 1, gap: 5, paddingTop: 4 }}>
                    <Text>{s.text}</Text>
                    {!!meta && (
                      <Text variant="small" color="muted">
                        {meta}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })
          ) : (
            <Text color="muted">No steps written down yet.</Text>
          )}
        </Section>
        {onServings && (
          <View style={styles.section}>
            <NutritionLabel recipe={recipe} servings={servings} />
          </View>
        )}
        {!!notes && (
          <Section title="Notes" right={notesAction}>
            {notes}
          </Section>
        )}
      </ScrollView>
      <View
        onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
        style={[styles.footer, { paddingBottom: 20 + insets.bottom }]}>
        {footer}
      </View>
    </View>
  );
}

/** One part of the recipe, under its heading. */
function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
          {title}
        </Text>
        {right}
      </View>
      {children}
    </View>
  );
}

/** The Notes section: the note itself and its tags. */
export function NotesSection({ notes, tags }: { notes?: string | null; tags: string[] }) {
  return (
    <View style={{ gap: 14 }}>
      {notes ? <Text>{notes}</Text> : <Text color="muted">No notes yet.</Text>}
      {tags.length > 0 && (
        <Chips>
          {tags.map((t) => (
            <Chip key={t} label={t} />
          ))}
        </Chips>
      )}
    </View>
  );
}

/** A small pencil and "Edit notes", for the Notes heading's row. */
export function EditNotes({ empty, onPress }: { empty: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" hitSlop={{ left: 10, right: 10 }} onPress={onPress} style={({ pressed }) => [styles.edit, pressed && { opacity: 0.5 }]}>
      <PencilLine size={14} strokeWidth={ICON_STROKE} color={colors.maroon} />
      <Text variant="small" color="maroon">
        {empty ? 'Add a note' : 'Edit notes'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  edit: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 19, overflow: 'hidden', zIndex: 1 },
  hero: { alignItems: 'center', gap: 6, paddingHorizontal: spacing.gutter, paddingBottom: 6 },
  cloth: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: CLOTH - BAR,
    overflow: 'hidden',
    borderBottomLeftRadius: 44,
    borderBottomRightRadius: 44,
  },
  season: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  facts: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: radii.lg,
    backgroundColor: colors.cream2,
  },
  fact: { flex: 1, gap: 2, paddingHorizontal: 6 },
  factLine: { borderLeftWidth: 1, borderLeftColor: colors.line },
  section: { paddingHorizontal: spacing.gutter, paddingTop: 24 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 4 },
  index: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.maroon, alignItems: 'center', justifyContent: 'center' },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: colors.line },
label: { padding: 16, paddingBottom: 10, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.outline, backgroundColor: colors.cream },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7 },
  thickRule: { height: 6, marginTop: 10, marginBottom: 2, backgroundColor: colors.ink },
  midRule: { height: 3, backgroundColor: colors.ink },
  thinRule: { height: 1, backgroundColor: 'rgba(42, 26, 30, 0.3)' },
  footer: { backgroundColor: colors.background, paddingTop: 18, paddingHorizontal: spacing.gutter, ...FOOTER_SHADOW },
});
