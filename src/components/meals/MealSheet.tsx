import { BookOpen, X } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Dish } from '@/components/recipes/Dish';
import { Art, Button, Chip, Chips, Input, Link, RoundButton, Sheet, Stepper, Text, toast } from '@/components/ui';
import { addDays, localDate } from '@/lib/goal-progress';
import {
  addNutrients,
  amountLabel,
  amountOf,
  amountStep,
  dayLabel,
  deleteMeal,
  MEAL_LABEL,
  MEAL_TYPES,
  nutrientsOf,
  parseQuickLog,
  saveMeal,
  withAmount,
  type MealDraft,
} from '@/lib/meals';
import { useCachedRecipe } from '@/lib/recipes';
import { colors } from '@/theme/tokens';

type Handlers = {
  onClose: () => void;
  onSaved?: () => void;
  /** Pick a recipe instead of typing, for the day and meal chosen so far. */
  onBook?: (into: Pick<MealDraft, 'date' | 'mealType'>) => void;
};

/**
 * The one place a meal is confirmed or changed: from a recipe, from quick text (check what was read), or a saved meal.
 * Opened with no items, it first asks what was eaten. Nothing is saved until Save.
 */
export function MealSheet({ draft, ...rest }: { draft: MealDraft | null } & Handlers) {
  return draft && <Editor draft={draft} {...rest} />;
}

const failed = (e: unknown) => toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });

function Editor({ draft, onClose, onSaved, onBook }: { draft: MealDraft } & Handlers) {
  const [mealType, setMealType] = useState(draft.mealType);
  const [date, setDate] = useState(draft.date);
  // Amounts change from the original item each time, so rounding never piles up.
  const [rows, setRows] = useState(() => draft.items.map((item, key) => ({ key, item, amount: amountOf(item) })));
  const [busy, setBusy] = useState<'save' | 'delete' | 'read' | null>(null);
  const [text, setText] = useState('');
  const [pickedMeal, setPickedMeal] = useState(false);

  const items = rows.map((r) => (r.amount === amountOf(r.item) ? r.item : withAmount(r.item, r.amount)));
  const total = addNutrients(items.map((i) => nutrientsOf(i.nutrition)));
  const missing = items.some((i) => !i.nutrition);
  const today = localDate();
  const dates = [...new Set([today, addDays(today, -1), draft.date])];
  const only = rows.length === 1 && rows[0].item.kind === 'RECIPE' ? rows[0].item : null;
  const recipe = useCachedRecipe(only?.recipeId ?? undefined);
  const meal = MEAL_LABEL[mealType].toLowerCase();

  const change = (key: number, amount: number) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, amount } : r)));

  const empty = !rows.length;

  async function read() {
    if (!text.trim() || busy) return;
    setBusy('read');
    try {
      const found = await parseQuickLog(text.trim());
      if (found.mealType && !pickedMeal) setMealType(found.mealType); // "idli for breakfast"; a meal tapped here wins
      setRows(found.items.map((item, key) => ({ key, item, amount: amountOf(item) })));
      if (!found.items.length) toast('Couldn’t find any food in that. Try “2 rotis and dal”.');
    } catch (e) {
      failed(e);
    } finally {
      setBusy(null);
    }
  }
  async function save() {
    setBusy('save');
    try {
      await saveMeal({ ...draft, date, mealType, items });
      onClose();
      onSaved?.();
      toast({ message: draft.id ? 'Meal updated' : `Added to ${meal}`, kind: 'success' });
    } catch (e) {
      failed(e);
      setBusy(null);
    }
  }
  async function remove() {
    setBusy('delete');
    try {
      await deleteMeal({ id: draft.id!, date: draft.date });
      onClose();
      toast({
        message: 'Meal deleted',
        kind: 'success',
        durationMs: 6000,
        action: { label: 'Undo', onPress: () => void saveMeal({ ...draft, id: undefined }).catch(failed) },
      });
    } catch (e) {
      failed(e);
      setBusy(null);
    }
  }

  return (
    <Sheet
      visible
      onClose={onClose}
      title={`${draft.id ? 'Edit' : empty ? 'Add' : draft.source === 'QUICK_TEXT' ? 'Review' : 'Log'} ${meal}`}
      footer={
        empty ? (
          <Button title="Review meal" fullWidth loading={busy === 'read'} disabled={!!busy || !text.trim()} onPress={read} />
        ) : (
          <>
            <Button title={draft.id ? 'Save changes' : 'Save meal'} fullWidth loading={busy === 'save'} disabled={!!busy} onPress={save} />
            {draft.id && (
              <Button title="Delete meal" variant="danger" fullWidth loading={busy === 'delete'} disabled={!!busy} onPress={remove} />
            )}
          </>
        )
      }>
      <View style={{ alignItems: 'center', gap: 2 }}>
        {only ? <Dish title={only.name} imageKey={recipe?.imageKey} size={116} /> : <Art name="bowls" size={112} />}
        {!empty && (
          <>
            <View style={styles.energy}>
              <Text variant="display">{Math.round(total.calories ?? 0).toLocaleString('en-IN')}</Text>
              <Text color="muted">kcal</Text>
            </View>
            <Text variant="small" color="muted" align="center">
              {Math.round(total.proteinG ?? 0)} g protein · {Math.round(total.carbsG ?? 0)} g carbs · {Math.round(total.fatG ?? 0)} g fat
            </Text>
          </>
        )}
      </View>
      <Chips>
        {dates.map((d) => (
          <Chip key={d} label={dayLabel(d)} selected={d === date} onPress={() => setDate(d)} />
        ))}
      </Chips>
      <Chips>
        {MEAL_TYPES.map((m) => (
          <Chip
            key={m}
            label={MEAL_LABEL[m]}
            selected={m === mealType}
            onPress={() => {
              setMealType(m);
              setPickedMeal(true);
            }}
          />
        ))}
      </Chips>
      {empty && (
        <View style={{ gap: 12 }}>
          <Input
            label="What did you eat?"
            value={text}
            onChangeText={setText}
            placeholder="2 rotis and a katori of dal"
            maxLength={500}
            returnKeyType="done"
            onSubmitEditing={read}
          />
          {onBook && <Link align="left" icon={BookOpen} title="Choose from your cookbook" onPress={() => onBook({ date, mealType })} />}
        </View>
      )}
      <View>
        {rows.map((r, i) => {
          const step = amountStep(items[i]);
          const kcal = nutrientsOf(items[i].nutrition).calories;
          const facts = [kcal == null ? 'No nutrition yet' : `${Math.round(kcal)} kcal`, r.item.grams && `${Math.round(items[i].grams!)} g`]
            .filter(Boolean)
            .join(' · ');
          return (
            <View key={r.key} style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong" numberOfLines={2}>
                  {r.item.name}
                </Text>
                {!only && (
                  <Text variant="small" color="muted">
                    {facts}
                  </Text>
                )}
              </View>
              <Stepper
                label={r.item.name}
                value={amountLabel(items[i])}
                minusDisabled={r.amount <= step}
                onMinus={() => change(r.key, r.amount - step)}
                onPlus={() => change(r.key, r.amount + step)}
              />
              {rows.length > 1 && (
                <RoundButton
                  icon={X}
                  tone="plain"
                  color={colors.maroon}
                  label={`Remove ${r.item.name}`}
                  onPress={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                />
              )}
            </View>
          );
        })}
      </View>
      {!empty && (
        <Text variant="small" color="muted">
          {missing
            ? 'Some nutrition isn’t worked out yet, so it won’t count towards the day.'
            : 'Estimated values. Adjust portions as needed.'}
        </Text>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  energy: { flexDirection: 'row', alignItems: 'baseline', gap: 7, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9 },
});
