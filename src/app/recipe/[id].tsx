import { router, useLocalSearchParams } from 'expo-router';
import { ChefHat, Ellipsis, Heart, Pencil, Share2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { MealSheet } from '@/components/meals/MealSheet';
import { goBack, Page, Pair, TopBar } from '@/components/Page';
import { CookMode } from '@/components/recipes/CookMode';
import { Dish } from '@/components/recipes/Dish';
import { EditNotes, NotesSection, orderedSteps, RecipeView } from '@/components/recipes/RecipeView';
import { ShareSheet } from '@/components/recipes/ShareSheet';
import { Button, Confirm, Input, Recovery, RoundButton, Sheet, Skeleton, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { mealTypeNow, recipeItem, type MealDraft } from '@/lib/meals';
import {
  attribution,
  deleteRecipe,
  dishFacts,
  getRecipe,
  noteOpened,
  toggleFavourite,
  updateRecipe,
  useCachedRecipe,
  type Recipe,
} from '@/lib/recipes';
import { inSeason, regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { colors } from '@/theme/tokens';

const failed = (e: unknown) => toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
const tagsOf = (r: Recipe) => (r.tags ?? []).filter((t): t is string => !!t && t !== 'sample');

function NotesSheet({ recipe, visible, onClose }: { recipe: Recipe; visible: boolean; onClose: () => void }) {
  const [notes, setNotes] = useState(recipe.notes ?? '');
  const [tags, setTags] = useState(tagsOf(recipe).join(', '));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const list = [...new Set(tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];
      // The development samples are found by this tag; the field doesn't show it, so keep it.
      if (recipe.tags?.includes('sample')) list.push('sample');
      await updateRecipe(recipe.id, { notes: notes.trim() || null, tags: list });
      onClose();
      toast({ kind: 'success', message: 'Notes saved' });
    } catch (e) {
      failed(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Kitchen notes"
      footer={<Button title="Save changes" onPress={save} loading={saving} fullWidth />}>
      <Input
        accessibilityLabel="Your notes"
        value={notes}
        onChangeText={setNotes}
        multiline
        placeholder="Less chilli for Riya. Soak the rajma overnight."
      />
      <Input label="Tags" value={tags} onChangeText={setTags} placeholder="sunday, moms, quick" hint="Separate with commas." autoCapitalize="none" />
    </Sheet>
  );
}

/** One recipe: read it, scale it, cook it step by step, log it, share it. */
export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const cached = useCachedRecipe(id);
  const [fetched, setFetched] = useState<Recipe | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const recipe = cached ?? fetched;

  const region = regionOf(useSession().profile?.homeCuisine);
  const [servings, setServings] = useState<number | null>(null);
  const [ticked, setTicked] = useState<number[]>([]);
  const [step, setStep] = useState(0);
  const [cooking, setCooking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mealDraft, setMealDraft] = useState<MealDraft | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (id) noteOpened(id);
  }, [id]);
  useEffect(() => {
    if (cached || !id) return;
    getRecipe(id)
      .then((r) => (r ? setFetched(r) : setLoadError('This recipe is no longer in your book.')))
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [cached, id, attempt]);

  if (!recipe)
    return (
      <Page top={<TopBar label="Recipe" />}>
        {loadError ? (
          <Recovery
            art="envelope"
            title="Recipe unavailable"
            message={loadError}
            onRetry={() => {
              setLoadError(null);
              setAttempt((n) => n + 1);
            }}
          />
        ) : (
          <View style={{ alignItems: 'center', gap: 18 }}>
            <Skeleton width={248} height={248} radius={124} />
            <Skeleton width="60%" height={30} />
            <Skeleton height={66} radius={18} />
            <Skeleton height={46} />
            <Skeleton height={46} />
            <Skeleton height={46} />
          </View>
        )}
      </Page>
    );

  const draft = recipe.status === 'DRAFT';
  const n = servings ?? recipe.servings;
  const steps = orderedSteps(recipe);
  const complete = !!steps.length && !!recipe.ingredients?.length;
  const c = recipe.creator;
  const from = c && c.type !== 'SELF' ? `From ${c.type === 'AI' ? 'Supermom' : c.name}` : null;
  const shared = recipe.sharedBy && `shared by ${recipe.sharedBy.handle ? `@${recipe.sharedBy.handle}` : recipe.sharedBy.name}`;
  const credit = [from, shared].filter(Boolean).join(' · ');
  const tick = (i: number) => setTicked((t) => (t.includes(i) ? t.filter((x) => x !== i) : [...t, i]));
  const log = () => setMealDraft({ date: localDate(), mealType: mealTypeNow(), items: [recipeItem(recipe)], source: 'RECIPE' });
  const edit = () => router.push({ pathname: '/recipe/edit', params: { id: recipe.id } });

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteRecipe(recipe.id);
      setConfirmDelete(false);
      goBack();
      toast({ kind: 'success', message: `${recipe.title} was deleted` });
    } catch (e) {
      setDeleting(false);
      failed(e);
    }
  };
  const fromMenu = (act: () => void) => () => {
    setMenuOpen(false);
    act();
  };

  return (
    <View style={{ flex: 1 }}>
      <RecipeView
        recipe={recipe}
        credit={credit}
        fresh={inSeason(recipe, localDate(), region)}
        servings={n}
        onServings={setServings}
        ticked={ticked}
        onTick={tick}
        actions={
          <>
            <RoundButton
              icon={Heart}
              fill={recipe.isFavorite ? colors.maroon : undefined}
              selected={!!recipe.isFavorite}
              label={recipe.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
              onPress={() => toggleFavourite(recipe).catch(failed)}
            />
            <RoundButton icon={Ellipsis} label="Recipe options" onPress={() => setMenuOpen(true)} />
          </>
        }
        notes={<NotesSection notes={recipe.notes} tags={tagsOf(recipe)} />}
        notesAction={<EditNotes empty={!recipe.notes && !tagsOf(recipe).length} onPress={() => setEditingNotes(true)} />}
        footer={
          <Pair>
            {draft ? (
              <Button title="Review draft" variant="secondary" grow onPress={edit} />
            ) : (
              <Button title="Log meal" variant="secondary" grow onPress={log} />
            )}
            <Button title="Start cooking" icon={ChefHat} grow disabled={!steps.length} onPress={() => setCooking(true)} />
          </Pair>
        }
      />

      <CookMode
        visible={cooking}
        title={recipe.title}
        steps={steps}
        step={step}
        onStep={setStep}
        onClose={() => setCooking(false)}
        onFinish={() => {
          setCooking(false);
          setStep(0);
          toast({ kind: 'success', message: 'Enjoy your meal', action: draft ? undefined : { label: 'Log meal', onPress: log }, durationMs: 6000 });
        }}
        ingredients={recipe.ingredients ?? []}
        factor={n / recipe.servings}
        ticked={ticked}
        onTick={tick}
      />

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Recipe options">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Dish title={recipe.title} imageKey={recipe.imageKey} size={68} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="dish">{recipe.title}</Text>
            <Text variant="small" color="muted">
              {attribution(recipe) ?? dishFacts(recipe)}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Edit" icon={Pencil} variant="secondary" grow onPress={fromMenu(edit)} />
          <Button
            title="Share"
            icon={Share2}
            variant="secondary"
            grow
            onPress={fromMenu(() => (complete ? setSharing(true) : toast('Add the ingredients and steps first, then share it.')))}
          />
        </View>
        <Button title="Delete recipe" variant="danger" fullWidth onPress={fromMenu(() => setConfirmDelete(true))} />
      </Sheet>

      <ShareSheet recipe={recipe} visible={sharing} onClose={() => setSharing(false)} />
      <MealSheet draft={mealDraft} onClose={() => setMealDraft(null)} />
      <NotesSheet key={`${recipe.id}-${editingNotes}`} recipe={recipe} visible={editingNotes} onClose={() => setEditingNotes(false)} />
      <Confirm
        visible={confirmDelete}
        title="Delete recipe?"
        message={`${recipe.title} will leave your book. Logged meals and shared copies stay.`}
        keep="Keep recipe"
        action="Delete recipe"
        busy={deleting}
        onKeep={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    </View>
  );
}
