import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Chip, Sheet, Stepper, Text, toast } from '@/components/ui';
import { addDays, localDate } from '@/lib/goal-progress';
import {
  amountLabel,
  amountOf,
  amountStep,
  addNutrients,
  dayLabel,
  deleteMeal,
  MEAL_LABEL,
  MEAL_TYPES,
  nutrientsOf,
  saveMeal,
  withAmount,
  type MealDraft,
} from '@/lib/meals';
import { colors, spacing } from '@/theme/tokens';

/**
 * The one place a meal is confirmed or changed: from a recipe, from quick text (check what was read), or a saved meal.
 * Nothing is saved until Save.
 */
export function MealSheet({ draft, onClose, onSaved }: { draft: MealDraft | null; onClose: () => void; onSaved?: () => void }) {
  return (
    <Sheet visible={!!draft} onClose={onClose} title={draft?.id ? 'Edit meal' : draft?.source === 'QUICK_TEXT' ? 'Is this right?' : 'Log this meal'}>
      {draft && <Editor draft={draft} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

function Editor({ draft, onClose, onSaved }: { draft: MealDraft; onClose: () => void; onSaved?: () => void }) {
  const [mealType, setMealType] = useState(draft.mealType);
  const [date, setDate] = useState(draft.date);
  // Amounts change from the original item each time, so rounding never piles up.
  const [rows, setRows] = useState(() => draft.items.map((item, key) => ({ key, item, amount: amountOf(item) })));
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);

  const items = rows.map((r) => (r.amount === amountOf(r.item) ? r.item : withAmount(r.item, r.amount)));
  const total = addNutrients(items.map((i) => nutrientsOf(i.nutrition)));
  const missing = items.some((i) => !i.nutrition);
  const today = localDate();
  const dates = [...new Set([today, addDays(today, -1), draft.date])];

  const change = (key: number, amount: number) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, amount } : r)));

  async function run(kind: 'save' | 'delete', action: () => Promise<unknown>, done: string) {
    setBusy(kind);
    try {
      await action();
      onClose();
      onSaved?.();
      toast({ message: done, kind: 'success' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.chips}>
        {MEAL_TYPES.map((m) => (
          <Chip key={m} label={MEAL_LABEL[m]} selected={m === mealType} onPress={() => setMealType(m)} />
        ))}
      </View>
      <View style={styles.chips}>
        {dates.map((d) => (
          <Chip key={d} label={dayLabel(d)} selected={d === date} onPress={() => setDate(d)} />
        ))}
      </View>

      <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
        {rows.map((r, i) => {
          const step = amountStep(items[i]);
          const kcal = nutrientsOf(items[i].nutrition).calories;
          return (
            <View key={r.key} style={[styles.row, i > 0 && styles.divider]}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2}>{r.item.name}</Text>
                <Text variant="caption" color="muted">
                  {[kcal == null ? 'No nutrition yet' : `${Math.round(kcal)} kcal`, r.item.grams && `${Math.round(items[i].grams!)} g`]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Stepper
                label={r.item.name}
                value={amountLabel(items[i])}
                minusDisabled={r.amount <= step}
                onMinus={() => change(r.key, r.amount - step)}
                onPlus={() => change(r.key, r.amount + step)}
              />
              {rows.length > 1 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${r.item.name}`}
                  hitSlop={8}
                  onPress={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <X size={18} strokeWidth={1.75} color={colors.muted} />
                </Pressable>
              )}
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.total}>
        <Text variant="bodyStrong">{Math.round(total.calories ?? 0)} kcal</Text>
        <Text variant="small" color="muted">
          {Math.round(total.proteinG ?? 0)} g protein · {Math.round(total.carbsG ?? 0)} g carbs · {Math.round(total.fatG ?? 0)} g fat
        </Text>
      </View>
      {(draft.source === 'QUICK_TEXT' || missing) && (
        <Text variant="caption" color="muted">
          {missing
            ? 'Some nutrition isn’t worked out yet, so it won’t count towards today.'
            : 'These are estimates for home cooking. Change the amounts if they look off.'}
        </Text>
      )}

      <Button
        title={draft.id ? 'Save changes' : 'Save meal'}
        fullWidth
        loading={busy === 'save'}
        disabled={!!busy}
        onPress={() =>
          run('save', () => saveMeal({ ...draft, date, mealType, items }), draft.id ? 'Meal updated' : `Added to ${MEAL_LABEL[mealType].toLowerCase()}`)
        }
      />
      {draft.id && (
        <Button
          title="Delete meal"
          variant="ghost"
          fullWidth
          loading={busy === 'delete'}
          disabled={!!busy}
          onPress={() => run('delete', () => deleteMeal({ id: draft.id!, date: draft.date }), 'Meal deleted')}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.xs },
});
