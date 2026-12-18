import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, Clock, EllipsisVertical, Heart, Leaf, Minus, Pencil, Plus, Share2, Trash2, Users } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MealSheet } from '@/components/meals/MealSheet';
import { RecipeArt } from '@/components/recipes/RecipeArt';
import { ShareSheet } from '@/components/recipes/ShareSheet';
import { ICON_STROKE } from '@/components/TabBar';
import { Button, EmptyState, Input, Sheet, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { mealTypeNow, recipeItem, type MealDraft } from '@/lib/meals';
import {
  attribution,
  caloriesPerServing,
  deleteRecipe,
  formatMinutes,
  getRecipe,
  scaledIngredient,
  toggleFavourite,
  totalTime,
  updateRecipe,
  useCachedRecipe,
  type IngredientLine,
  type NutritionFacts,
  type Recipe,
  type RecipeStep,
} from '@/lib/recipes';
import { inSeason, regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { colors, radii, spacing, type } from '@/theme/tokens';

/** Every recipe page's photo is this tall (plus the status-bar inset), whatever the recipe. */
const HERO_HEIGHT = 260;
const MIN_SERVINGS = 1;
const MAX_SERVINGS = 20;
const RESOURCE_LABEL: Record<string, string> = {
  BURNER: 'Burner',
  OVEN: 'Oven',
  PRESSURE_COOKER: 'Pressure cooker',
  PARAAT: 'Paraat',
  MICROWAVE: 'Microwave',
};

/** Ingredients in their groups ("For the tadka"), keeping the original order. */
function groupIngredients(lines: (IngredientLine | null)[]) {
  const groups: { name: string | null; lines: IngredientLine[] }[] = [];
  for (const l of lines) {
    if (!l) continue;
    const name = l.group ?? null;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.lines.push(l);
    else groups.push({ name, lines: [l] });
  }
  return groups;
}

/** Round white button floating over the photo. */
function RoundButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.round, pressed && { opacity: 0.8 }]}>
      {children}
    </Pressable>
  );
}

/** Small − n + stepper that sits at the end of the info row. */
function ServingsStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <View style={styles.stepper} accessibilityLabel={`${value} servings`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fewer servings"
        hitSlop={6}
        disabled={value <= MIN_SERVINGS}
        onPress={() => onChange(value - 1)}
        style={styles.stepBtn}>
        <Minus size={12} strokeWidth={2.25} color={value <= MIN_SERVINGS ? colors.line : colors.maroon} />
      </Pressable>
      <Users size={11} strokeWidth={ICON_STROKE} color={colors.muted} />
      <Text variant="caption" style={styles.stepValue}>
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More servings"
        hitSlop={6}
        disabled={value >= MAX_SERVINGS}
        onPress={() => onChange(value + 1)}
        style={styles.stepBtn}>
        <Plus size={12} strokeWidth={2.25} color={value >= MAX_SERVINGS ? colors.line : colors.maroon} />
      </Pressable>
    </View>
  );
}

/** Numbered steps joined by a line, like a timeline. */
function StepsTimeline({ steps }: { steps: RecipeStep[] }) {
  return (
    <View>
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const meta = [s.durationMin ? formatMinutes(s.durationMin) : null, s.resource && s.resource !== 'NONE' ? RESOURCE_LABEL[s.resource] : null]
          .filter(Boolean)
          .join(' · ');
        return (
          <View key={i} style={styles.step}>
            <View style={styles.rail}>
              <View style={styles.node}>
                <Text variant="caption" color="white" style={{ fontWeight: '700' }}>
                  {i + 1}
                </Text>
              </View>
              {!last && <View style={styles.railLine} />}
            </View>
            <View style={[styles.stepBody, !last && { paddingBottom: spacing.lg }]}>
              <Text>{s.text}</Text>
              {!!meta && (
                <View style={styles.stepMeta}>
                  <Clock size={12} strokeWidth={ICON_STROKE} color={colors.muted} />
                  <Text variant="caption" color="muted">
                    {meta}
                  </Text>
                </View>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Nutrition as on food packaging: one row per nutrient, per serving and for all servings. */
function NutritionLabel({ recipe, servings }: { recipe: Recipe; servings: number }) {
  const per: Partial<NutritionFacts> = recipe.nutrition?.perServing ?? { calories: caloriesPerServing(recipe) };
  const computed = !!recipe.nutrition?.perServing;
  const rows: { label: string; key: keyof NutritionFacts; unit: string; sub?: boolean; strong?: boolean }[] = [
    { label: 'Energy', key: 'calories', unit: 'kcal', strong: true },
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
    return `${unit === 'kcal' || unit === 'mg' || n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ${unit}`;
  };
  return (
    <View style={styles.label}>
      <Text style={styles.labelTitle}>Nutrition information</Text>
      <Text variant="caption" color="muted">
        Approximate values
      </Text>
      <View style={styles.thickRule} />
      <View style={styles.labelRow}>
        <Text variant="small" style={[styles.labelName, { fontWeight: '700' }]}>
          Nutrient
        </Text>
        <Text variant="small" style={[styles.labelCell, { fontWeight: '700' }]}>
          Per serving
        </Text>
        <Text variant="small" style={[styles.labelCell, { fontWeight: '700' }]}>
          {servings} {servings === 1 ? 'serving' : 'servings'}
        </Text>
      </View>
      <View style={styles.thinRule} />
      {rows.map((r, i) => (
        <View key={r.key}>
          <View style={[styles.labelRow, i === rows.length - 1 && { paddingBottom: 0 }]}>
            <Text
              variant="small"
              style={[styles.labelName, r.sub && { paddingLeft: spacing.md, fontStyle: 'italic' }, r.strong && { fontWeight: '700' }]}>
              {r.label}
            </Text>
            <Text variant="small" style={[styles.labelCell, r.strong && { fontWeight: '700' }]}>
              {fmt(per[r.key], r.unit)}
            </Text>
            <Text variant="small" style={[styles.labelCell, r.strong && { fontWeight: '700' }]}>
              {fmt(per[r.key], r.unit, servings)}
            </Text>
          </View>
          {i < rows.length - 1 && <View style={i === 0 ? styles.midRule : styles.thinRule} />}
        </View>
      ))}
      {!computed && (
        <Text variant="caption" color="muted" style={{ marginTop: spacing.sm }}>
          Energy is an estimate for now. The full breakdown will be worked out from the ingredients soon.
        </Text>
      )}
    </View>
  );
}

/** The ⋮ menu: edit, share, delete. Drops down under the button. */
function MoreMenu({
  visible,
  top,
  onClose,
  onEdit,
  onShare,
  onDelete,
}: {
  visible: boolean;
  top: number;
  onClose: () => void;
  onEdit: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const items = [
    { label: 'Edit recipe', icon: Pencil, color: colors.ink, onPress: onEdit },
    { label: 'Share', icon: Share2, color: colors.ink, onPress: onShare },
    { label: 'Delete recipe', icon: Trash2, color: colors.warn, onPress: onDelete },
  ];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      <View style={[styles.menu, { top }]}>
        {items.map((it, i) => (
          <Pressable
            key={it.label}
            accessibilityRole="menuitem"
            onPress={() => {
              onClose();
              it.onPress();
            }}
            style={({ pressed }) => [styles.menuItem, i > 0 && styles.menuDivider, pressed && { backgroundColor: colors.cream2 }]}>
            <it.icon size={18} strokeWidth={ICON_STROKE} color={it.color} />
            <Text style={{ color: it.color }}>{it.label}</Text>
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

function NotesSheet({ recipe, visible, onClose }: { recipe: Recipe; visible: boolean; onClose: () => void }) {
  const [notes, setNotes] = useState(recipe.notes ?? '');
  const [tags, setTags] = useState((recipe.tags ?? []).filter(Boolean).join(', '));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const tagList = [...new Set(tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];
      await updateRecipe(recipe.id, { notes: notes.trim() || null, tags: tagList });
      onClose();
    } catch (e) {
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Notes and tags">
      <View style={{ gap: spacing.md }}>
        <Input
          label="Your notes"
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder="Less chilli for Riya. Soak the rajma overnight."
        />
        <Input
          label="Tags"
          value={tags}
          onChangeText={setTags}
          placeholder="Sunday, mom's, quick"
          hint="Separate tags with commas."
          autoCapitalize="none"
        />
        <Button title="Save" onPress={save} loading={saving} fullWidth />
      </View>
    </Sheet>
  );
}


export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const cached = useCachedRecipe(id);
  const [fetched, setFetched] = useState<Recipe | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const recipe = cached ?? fetched;

  const region = regionOf(useSession().profile?.homeCuisine);
  const [servings, setServings] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mealDraft, setMealDraft] = useState<MealDraft | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (cached || !id) return;
    getRecipe(id)
      .then((r) => (r ? setFetched(r) : setLoadError('This recipe is no longer in your book.')))
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [cached, id]);

  if (!recipe) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        {loadError ? (
          <EmptyState title="Can't open this recipe" message={loadError} actionLabel="Back to my recipes" onAction={() => router.back()} />
        ) : (
          <ActivityIndicator color={colors.maroon} />
        )}
      </View>
    );
  }

  const n = servings ?? recipe.servings;
  const factor = n / recipe.servings;
  const credit = attribution(recipe);
  const steps = ([...(recipe.steps ?? [])].filter(Boolean) as RecipeStep[]).sort((a, b) => a.order - b.order);
  const tags = (recipe.tags ?? []).filter((t): t is string => !!t && t !== 'sample');
  const fresh = inSeason(recipe, localDate(), region);
  const info = [
    formatMinutes(totalTime(recipe)),
    recipe.course?.find(Boolean),
    recipe.cuisine,
    `${Math.round(caloriesPerServing(recipe))} kcal`,
  ].filter(Boolean);
  const menuTop = insets.top + spacing.sm + 40 + spacing.xs;

  const fav = async () => {
    try {
      await toggleFavourite(recipe);
    } catch (e) {
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteRecipe(recipe.id);
      setConfirmDelete(false);
      router.back();
      toast(`Deleted "${recipe.title}".`);
    } catch (e) {
      setDeleting(false);
      toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxxl }}>
        <RecipeArt title={recipe.title} course={recipe.course} imageKey={recipe.imageKey} height={HERO_HEIGHT + insets.top} iconSize={64} />

        <View style={styles.body}>
          {/* Name, credit, and the info row with the servings stepper at its end. */}
          <View style={{ gap: spacing.xs }}>
            <Text variant="title" color="maroonInk">
              {recipe.title}
            </Text>
            {credit && (
              <Text variant="small" color="orange" style={{ fontWeight: '600' }}>
                {credit}
              </Text>
            )}
            {!!recipe.source?.url && (
              <Pressable
                accessibilityRole="link"
                hitSlop={6}
                onPress={() => Linking.openURL(recipe.source!.url!).catch(() => toast('Couldn’t open the link.'))}>
                <Text variant="small" color="maroon" style={{ fontWeight: '600', textDecorationLine: 'underline' }}>
                  {recipe.source.type === 'YOUTUBE' ? 'Watch the original video' : 'View the original recipe'}
                </Text>
              </Pressable>
            )}
            <View style={styles.infoRow}>
              <Text variant="small" color="muted" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ flex: 1 }}>
                {info.join(' · ')}
              </Text>
              <ServingsStepper value={n} onChange={setServings} />
            </View>
            {fresh.length > 0 && (
              <View style={styles.season}>
                <Leaf size={14} strokeWidth={2} color={colors.maroonInk} />
                <Text variant="small" color="maroonInk" style={{ flex: 1 }}>
                  In season now: {fresh.slice(0, 3).join(', ').toLowerCase()}
                </Text>
              </View>
            )}
          </View>

          {recipe.status !== 'DRAFT' && (
            <Button
              title="Log this meal"
              fullWidth
              onPress={() =>
                setMealDraft({ date: localDate(), mealType: mealTypeNow(), items: [recipeItem(recipe)], source: 'RECIPE' })
              }
            />
          )}

          <View style={styles.hr} />

          {!!recipe.description && <Text>{recipe.description}</Text>}

          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text variant="heading" color="maroonInk">
                Ingredients
              </Text>
              <Text variant="small" color="muted">
                {factor !== 1 ? `scaled for ${n}` : `for ${n} ${n === 1 ? 'serving' : 'servings'}`}
              </Text>
            </View>
            <View style={styles.box}>
              {groupIngredients(recipe.ingredients ?? []).map((g, gi) => (
                <View key={gi}>
                  {g.name && (
                    <Text variant="small" color="muted" style={styles.groupName}>
                      {g.name}
                    </Text>
                  )}
                  {g.lines.map((l, i) => (
                    <View key={i} style={[styles.ingredient, (gi > 0 || i > 0) && styles.rowDivider]}>
                      <View style={styles.dot} />
                      <Text style={{ flex: 1 }}>
                        {scaledIngredient(l, factor)}
                        {l.optional ? <Text color="muted"> (optional)</Text> : null}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text variant="heading" color="maroonInk">
              Steps
            </Text>
            <StepsTimeline steps={steps} />
          </View>

          <NutritionLabel recipe={recipe} servings={n} />

          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text variant="heading" color="maroonInk">
                Notes
              </Text>
              <Pressable onPress={() => setEditingNotes(true)} hitSlop={8}>
                <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
                  Edit
                </Text>
              </Pressable>
            </View>
            {recipe.notes ? <Text>{recipe.notes}</Text> : <Text color="muted">No notes yet.</Text>}
            {!!tags.length && (
              <View style={styles.tags}>
                {tags.map((t) => (
                  <View key={t} style={styles.tag}>
                    <Text variant="small" color="maroonInk">
                      #{t}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Floating controls over the photo. */}
      <View style={[styles.topBar, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
        <RoundButton label="Back" onPress={() => router.back()}>
          <ChevronLeft size={22} strokeWidth={2} color={colors.maroonInk} />
        </RoundButton>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <RoundButton label={recipe.isFavorite ? 'Remove from favourites' : 'Add to favourites'} onPress={fav}>
            <Heart
              size={20}
              strokeWidth={ICON_STROKE}
              color={recipe.isFavorite ? colors.heart : colors.maroonInk}
              fill={recipe.isFavorite ? colors.heart : 'transparent'}
            />
          </RoundButton>
          <RoundButton label="More options" onPress={() => setMenuOpen(true)}>
            <EllipsisVertical size={20} strokeWidth={ICON_STROKE} color={colors.maroonInk} />
          </RoundButton>
        </View>
      </View>

      <MoreMenu
        visible={menuOpen}
        top={menuTop}
        onClose={() => setMenuOpen(false)}
        onEdit={() => router.push({ pathname: '/recipe/edit', params: { id: recipe.id } })}
        onShare={() => (recipe.status === 'DRAFT' ? toast('Save this draft to your book first.') : setSharing(true))}
        onDelete={() => setConfirmDelete(true)}
      />

      <ShareSheet recipe={recipe} visible={sharing} onClose={() => setSharing(false)} />

      <MealSheet draft={mealDraft} onClose={() => setMealDraft(null)} />

      <NotesSheet key={`${recipe.id}-${editingNotes}`} recipe={recipe} visible={editingNotes} onClose={() => setEditingNotes(false)} />

      <Sheet visible={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete "${recipe.title}"?`}>
        <View style={{ gap: spacing.md }}>
          <Text color="muted">
            It will be removed from your book. Meals you already logged and links you already shared keep their copy.
          </Text>
          <Button title="Delete recipe" onPress={remove} loading={deleting} fullWidth />
          <Button title="Keep it" variant="ghost" onPress={() => setConfirmDelete(false)} fullWidth />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  body: {
    marginTop: -radii.xl,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    backgroundColor: colors.background,
    padding: spacing.lg,
    gap: spacing.xl,
  },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 26,
    paddingHorizontal: 1,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  stepBtn: { width: 22, height: 24, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 12, textAlign: 'center', fontWeight: '700', color: colors.ink },
  season: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hr: { height: 1, backgroundColor: colors.line },
  section: { gap: spacing.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  box: {
    backgroundColor: colors.white,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
  },
  groupName: { fontWeight: '700', paddingTop: spacing.md },
  ingredient: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.sm + 2 },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.line },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.orange, marginTop: 8 },
  step: { flexDirection: 'row', gap: spacing.md },
  rail: { width: 26, alignItems: 'center' },
  node: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.maroon,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railLine: { flex: 1, width: 2, marginVertical: 4, borderRadius: 1, backgroundColor: colors.orangeSoft },
  stepBody: { flex: 1, gap: spacing.xs, paddingTop: 2 },
  stepMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  label: {
    backgroundColor: colors.cream,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#F1D5BF',
    padding: spacing.md,
  },
  labelTitle: { ...type.heading, color: colors.ink },
  labelRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  labelName: { flex: 1.4, color: colors.ink },
  labelCell: { flex: 1, textAlign: 'right', color: colors.ink },
  thickRule: { height: 6, backgroundColor: colors.ink, marginTop: spacing.sm, marginBottom: 2 },
  midRule: { height: 3, backgroundColor: colors.ink },
  thinRule: { height: StyleSheet.hairlineWidth * 2, backgroundColor: 'rgba(42,26,30,0.35)' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tag: { paddingHorizontal: spacing.md, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: colors.cream },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  menu: {
    position: 'absolute',
    right: spacing.lg,
    minWidth: 190,
    backgroundColor: colors.white,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    elevation: 3,
    shadowColor: colors.maroonInk,
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  menuDivider: { borderTopWidth: 1, borderTopColor: colors.line },
});
