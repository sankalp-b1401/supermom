import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronRight, Target } from 'lucide-react-native';
import { createElement, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { goalIcon } from '@/components/goals/look';
import { ICON_STROKE } from '@/components/TabBar';
import { Button, Card, Chip, Input, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { isWinter } from '@/lib/seasonal';
import { goalRuleText, nutrient, NUTRIENTS, saveGoal, TEMPLATES, useGoals, useToday, type Goal, type GoalTemplate } from '@/lib/goals';
import { colors, spacing } from '@/theme/tokens';

type Form = {
  templateId: string | null;
  kind: 'NUTRIENT' | 'HABIT';
  nutrientKey: string;
  title: string;
  comparator: 'AT_LEAST' | 'AT_MOST' | 'RANGE';
  target: string;
  targetMax: string;
  unit: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  why?: string;
};

const toForm = (g: Goal | GoalTemplate): Form => ({
  templateId: g.templateId ?? null,
  kind: g.kind ?? 'NUTRIENT',
  nutrientKey: g.nutrientKey ?? 'proteinG',
  title: g.title,
  comparator: g.comparator ?? 'AT_LEAST',
  target: String(g.target),
  targetMax: g.targetMax ? String(g.targetMax) : '',
  unit: g.unit ?? '',
  period: g.period ?? 'DAILY',
  why: 'why' in g ? g.why : undefined,
});

const OWN: Form = {
  templateId: null,
  kind: 'HABIT',
  nutrientKey: 'fiberG',
  title: '',
  comparator: 'AT_LEAST',
  target: '',
  targetMax: '',
  unit: 'times',
  period: 'DAILY',
};

/** New goal (pick a template or make your own), or edit one (`id`). */
export default function GoalEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { items } = useGoals();
  const [chosen, setChosen] = useState<Form | null>(null);
  const editing = items.find((i) => i.goal.id === id)?.goal;
  const left = TEMPLATES.filter((t) => !items.some((i) => i.goal.templateId === t.templateId));
  const winter = isWinter(useToday());
  const cold = left.filter((t) => winter && t.winter);
  const rest = left.filter((t) => !cold.includes(t));
  const form = chosen ?? (editing ? toForm(editing) : null);

  if (id && !editing) {
    return (
      <Text color="muted" align="center" style={{ padding: spacing.xl }}>
        This goal is gone. It may have been deleted.
      </Text>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: id ? 'Edit goal' : 'New goal' }} />
      {form ? (
        <GoalForm key={form.templateId ?? 'own'} initial={form} id={id} onBack={id ? undefined : () => setChosen(null)} />
      ) : (
        <FormScreen subtitle="Start from one of these, or make your own. You can change the numbers next.">
          {cold.length > 0 && (
            <Text variant="heading" color="maroonInk">
              For winter ❄️
            </Text>
          )}
          {cold.map((t) => (
            <TemplateCard key={t.templateId} template={t} why onPress={() => setChosen(toForm(t))} />
          ))}
          {cold.length > 0 && (
            <Text variant="heading" color="maroonInk">
              Any time
            </Text>
          )}
          {rest.map((t) => (
            <TemplateCard key={t.templateId} template={t} onPress={() => setChosen(toForm(t))} />
          ))}
          <Card flat tone="cream" onPress={() => setChosen(OWN)} style={styles.template}>
            <Target size={24} strokeWidth={ICON_STROKE} color={colors.maroon} />
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              Make your own
            </Text>
            <ChevronRight size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
          </Card>
        </FormScreen>
      )}
    </>
  );
}

function TemplateCard({ template: t, why, onPress }: { template: GoalTemplate; why?: boolean; onPress: () => void }) {
  return (
    <Card flat onPress={onPress} style={styles.template}>
      {createElement(goalIcon(t.templateId), { size: 24, strokeWidth: ICON_STROKE, color: colors.maroon })}
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{t.title}</Text>
        <Text variant="small" color="muted">
          {goalRuleText(t)}
          {why ? `. ${t.why}` : ''}
        </Text>
      </View>
      <ChevronRight size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
    </Card>
  );
}

function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: spacing.xs }}>
      <Text variant="small" color="muted" style={{ fontWeight: '600' }}>
        {label}
      </Text>
      <View style={styles.chips}>
        {options.map(([v, text]) => (
          <Chip key={v} label={text} selected={v === value} onPress={() => onChange(v)} />
        ))}
      </View>
    </View>
  );
}

const toNumber = (s: string) => Number(s.replace(',', '.'));

function GoalForm({ initial, id, onBack }: { initial: Form; id?: string; onBack?: () => void }) {
  const [f, setF] = useState(initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));

  const own = !f.templateId;
  const habit = f.kind === 'HABIT';
  const range = !habit && f.comparator === 'RANGE';
  const followed = nutrient(f.nutrientKey);
  const unit = habit ? f.unit.trim() : (followed?.unit ?? '');
  const title = f.title.trim() || (habit ? '' : (followed?.label ?? ''));
  const target = toNumber(f.target);
  const max = toNumber(f.targetMax);
  const errors = {
    title: title ? undefined : 'Give it a name.',
    target: target > 0 && target <= 100000 ? undefined : 'Enter a number above 0.',
    max: !range || max > target ? undefined : 'This should be more than the first number.',
  };

  async function save() {
    setTried(true);
    if (errors.title || errors.target || errors.max) return;
    setBusy(true);
    try {
      const saved = await saveGoal(
        {
          title,
          kind: f.kind,
          nutrientKey: habit ? null : f.nutrientKey,
          habitLabel: habit ? (TEMPLATES.find((t) => t.templateId === f.templateId)?.habitLabel ?? title) : null,
          comparator: habit ? 'AT_LEAST' : f.comparator,
          target,
          targetMax: range ? max : null,
          unit: unit || null,
          period: f.period,
          templateId: f.templateId,
          ...(id ? {} : { active: true, startDate: localDate() }),
        },
        id,
      );
      // A new goal opens on its page, where Supermom suggests a reminder for it.
      if (id) router.back();
      else router.replace({ pathname: '/goal/[id]', params: { id: saved.id } });
      toast({ message: id ? 'Goal updated' : 'Goal added', kind: 'success' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <FormScreen
      title={own ? undefined : f.title}
      subtitle={f.why}
      footer={
        <>
          <Button title={id ? 'Save changes' : 'Add goal'} fullWidth loading={busy} onPress={save} />
          {onBack && <Button title="Choose another" variant="ghost" fullWidth onPress={onBack} />}
        </>
      }>
      {own && !id && (
        <Choice
          label="What kind?"
          value={f.kind}
          options={[
            ['HABIT', 'Something I tick off'],
            ['NUTRIENT', 'A nutrient from my meals'],
          ]}
          onChange={(kind) => set({ kind })}
        />
      )}
      {own && !habit && !id && (
        <Choice
          label="Which nutrient?"
          value={f.nutrientKey}
          options={NUTRIENTS.map((n) => [n.key, n.label])}
          onChange={(nutrientKey) => set({ nutrientKey })}
        />
      )}
      {own && (
        <Input
          label="Name"
          value={f.title}
          onChangeText={(t) => set({ title: t })}
          placeholder={habit ? 'Walk after dinner' : followed?.label}
          error={tried ? errors.title : undefined}
          maxLength={40}
        />
      )}
      <Choice
        label="How often?"
        value={f.period}
        options={[
          ['DAILY', 'Every day'],
          ['WEEKLY', 'Every week'],
          ['MONTHLY', 'Every month'],
        ]}
        onChange={(period) => set({ period })}
      />
      {!habit && (
        <Choice
          label="Aim for"
          value={f.comparator}
          options={[
            ['AT_LEAST', 'At least'],
            ['AT_MOST', 'At most'],
            ['RANGE', 'Between'],
          ]}
          onChange={(comparator) => set({ comparator })}
        />
      )}
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <Input
            label={`${range ? 'From' : 'How much'}${unit && !(own && habit) ? ` (${unit})` : ''}`}
            value={f.target}
            onChangeText={(t) => set({ target: t })}
            keyboardType="decimal-pad"
            error={tried ? errors.target : undefined}
          />
        </View>
        {range && (
          <View style={{ flex: 1 }}>
            <Input
              label={`To (${unit})`}
              value={f.targetMax}
              onChangeText={(t) => set({ targetMax: t })}
              keyboardType="decimal-pad"
              error={tried ? errors.max : undefined}
            />
          </View>
        )}
        {own && habit && (
          <View style={{ flex: 1 }}>
            <Input
              label="Counted in"
              value={f.unit}
              onChangeText={(t) => set({ unit: t })}
              placeholder="times"
              autoCapitalize="none"
              maxLength={20}
            />
          </View>
        )}
      </View>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  template: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
