import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DishRow } from '@/components/recipes/Dish';
import { GapForm } from '@/components/recipes/ImportParts';
import { Chip, Text } from '@/components/ui';
import type { AddRecipe } from '@/lib/agent';
import { formRows, getImportJob, replyToImport, watchImport, type FormValue, type ImportJob } from '@/lib/imports';
import { fetchRecipe, formatMinutes, totalTime, useCachedRecipe } from '@/lib/recipes';
import { colors, radii } from '@/theme/tokens';

import { Markdown } from './Markdown';
import { Thinking } from './Thinking';

/**
 * ADD_RECIPE: the cook's own recipe, being added by the add-recipe agent in the background while they stay in the chat.
 * Shows how far it is, then what it asks (the form and the choices are answered here, anything else as a message), then
 * the draft to review. `asked`: its question was answered by a later message, whose card carries on from there.
 */
export function AddRecipeCard({ recipe: { jobId, turn = 0 }, asked, onChange }: { recipe: AddRecipe; asked?: string; onChange?: () => void }) {
  const [job, setJob] = useState<ImportJob | null>(null);
  const [answered, setAnswered] = useState(turn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const replaced = asked !== undefined;
  const grown = useRef(onChange);
  useEffect(() => {
    grown.current = onChange;
  });

  useEffect(() => {
    if (replaced) return;
    let live = true;
    const stop = watchImport(
      jobId,
      (j) => {
        grown.current?.();
        setJob(j);
        setBusy(false);
      },
      answered,
    );
    // Jobs are kept for a week; the recipe itself stays in the book.
    getImportJob(jobId)
      .then((j) => {
        if (!live || j) return;
        stop();
        setGone(true);
      })
      .catch(() => {});
    return () => {
      live = false;
      stop();
    };
  }, [jobId, answered, replaced]);

  const recipeId = job?.status === 'READY' ? (job.recipeId ?? undefined) : undefined;
  const recipe = useCachedRecipe(recipeId);
  useEffect(() => {
    if (recipeId) fetchRecipe(recipeId).then(() => grown.current?.()).catch(() => {});
  }, [recipeId]);

  if (replaced) return asked ? <Markdown text={asked} /> : null;
  if (gone) return <Text color="muted">Recipes you finish adding are in your book.</Text>;

  const reply = async (a: { text?: string; values?: FormValue[] }) => {
    const at = job?.agentTurn;
    if (at == null) return;
    setBusy(true);
    setError(null);
    try {
      await replyToImport({ jobId, turn: at, ...a });
    } catch {
      // It may have arrived even though the answer to us didn't.
      const now = await getImportJob(jobId).catch(() => null);
      if (!now || (now.status === 'NEEDS_INPUT' && now.agentTurn === at)) {
        setError("Couldn't send that. Please try again.");
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setJob(null);
    setAnswered(at);
  };

  switch (job?.status) {
    case 'NEEDS_INPUT': {
      const rows = formRows(job.agentForm);
      const quick = rows.length ? [] : (job.quickReplies ?? []).filter((q): q is string => !!q);
      return (
        <View style={{ gap: 14 }}>
          {!!job.agentMessage && <Markdown text={job.agentMessage} />}
          {rows.length > 0 && (
            <View style={styles.card}>
              <GapForm key={job.agentTurn} rows={rows} busy={busy} onSubmit={(values) => void reply({ values })} />
            </View>
          )}
          {quick.length > 0 && (
            <View style={styles.chips}>
              {quick.map((q) => (
                <Chip key={q} label={q} disabled={busy} onPress={() => void reply({ text: q })} />
              ))}
            </View>
          )}
          {error && (
            <Text variant="small" color="warn" accessibilityLiveRegion="polite">
              {error}
            </Text>
          )}
        </View>
      );
    }
    case 'READY': {
      const draft = recipe?.status !== 'SAVED';
      return (
        <View style={{ gap: 10 }}>
          <Text>{draft ? 'Your recipe is written out. Have a look before you save it.' : 'It’s in your book.'}</Text>
          {recipe && (
            <DishRow
              title={recipe.title}
              imageKey={recipe.imageKey}
              meta={[draft && 'Draft', formatMinutes(totalTime(recipe))].filter(Boolean).join(' · ')}
              label={draft ? `Review the draft of ${recipe.title}` : `Open ${recipe.title}`}
              onPress={() =>
                draft
                  ? router.push({ pathname: '/recipe/edit', params: { id: recipe.id, from: 'book' } })
                  : router.push({ pathname: '/recipe/[id]', params: { id: recipe.id } })
              }
            />
          )}
        </View>
      );
    }
    case 'NOT_A_RECIPE':
    case 'FAILED':
      return <Text>{job.error ?? 'I couldn’t add that recipe. Please send it again.'}</Text>;
    default:
      return <Thinking text={job?.progressMessage ?? 'Reading your recipe…'} />;
  }
}

const styles = StyleSheet.create({
  card: { padding: 14, borderRadius: radii.xl, borderWidth: 1.5, borderColor: colors.orange, backgroundColor: colors.cream2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
