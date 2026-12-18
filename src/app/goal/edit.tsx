import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pencil } from 'lucide-react-native';
import { Fragment, useCallback, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { goalIcon } from '@/components/goals/look';
import { goBack, Mast, Page, Pair, TopBar } from '@/components/Page';
import { Button, Chip, Chips, Dashes, Input, Link, Recovery, Row, Skeleton, Text, toast } from '@/components/ui';
import { localDate } from '@/lib/goal-progress';
import { nutrient, NUTRIENTS, saveGoal, TEMPLATES, useGoals, useToday, type Goal, type GoalTemplate } from '@/lib/goals';
import { isWinter } from '@/lib/seasonal';
import { colors, fonts, radii } from '@/theme/tokens';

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
  target: '1',
  targetMax: '',
  unit: 'times',
  period: 'DAILY',
};

const EVERY = { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly' } as const;
/** "Daily · from meals", "Daily limit", "Daily · count by katori". */
const templateNote = (t: GoalTemplate) => {
  const every = EVERY[t.period ?? 'DAILY'];
  if (t.kind === 'HABIT') return `${every} · count by ${(t.unit ?? 'times').replace(/(ss)es$|s$/, '$1')}`;
  return t.comparator === 'AT_MOST' ? `${every} limit` : `${every} · from meals`;
};

/** New goal (pick a template or make your own), or edit one (`id`). */
export default function GoalEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { items, status } = useGoals();
  const [chosen, setChosen] = useState<Form | null>(null);
  const editing = items.find((i) => i.goal.id === id)?.goal;
  const left = TEMPLATES.filter((t) => !items.some((i) => i.goal.templateId === t.templateId));
  const winter = isWinter(useToday());
  const cold = left.filter((t) => winter && t.winter);
  const rest = left.filter((t) => !cold.includes(t));
  const form = chosen ?? (editing ? toForm(editing) : null);

  // The phone's back button goes from the form to the choices first, like the page's own.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!chosen) return false;
        setChosen(null);
        return true;
      });
      return () => sub.remove();
    }, [chosen]),
  );

  if (form)
    return <GoalForm key={form.templateId ?? 'own'} initial={form} id={id} onBack={id ? undefined : () => setChosen(null)} />;
  if (id)
    return (
      <Page top={<TopBar label="Edit goal" />}>
        {status === 'ready' || status === 'error' ? (
          <Recovery art="water" title="Goal unavailable" message="It may have been deleted." retryTitle="See my goals" onRetry={() => router.navigate('/goals')} />
        ) : (
          <Skeleton height={140} />
        )}
      </Page>
    );
  return (
    <Page
      top={<TopBar label="New goal" />}
      header={<Mast eyebrow="Pick a template" title={'What matters\nto you?'} art="basket" />}
      footer={<Button title="Custom goal" variant="secondary" icon={Pencil} fullWidth onPress={() => setChosen(OWN)} />}>
      {cold.length > 0 && (
        <>
          <Text variant="heading">In season</Text>
          <View style={styles.season}>
            {cold.map((t, i) => (
              <Fragment key={t.templateId}>
                {i > 0 && <Dashes color={colors.outline} />}
                <Row icon={goalIcon(t.templateId)} title={t.title} note={templateNote(t)} onPress={() => setChosen(toForm(t))} />
              </Fragment>
            ))}
          </View>
        </>
      )}
      {rest.length > 0 && (
        <>
          <Text variant="heading">Everyday goals</Text>
          <View>
            {rest.map((t, i) => (
              <Row key={t.templateId} line={i > 0} icon={goalIcon(t.templateId)} title={t.title} note={templateNote(t)} onPress={() => setChosen(toForm(t))} />
            ))}
          </View>
        </>
      )}
      {!left.length && <Text color="muted">You’re following every template already. Make a goal of your own.</Text>}
    </Page>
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
    <View style={{ gap: 10 }}>
      <Text variant="label">{label}</Text>
      <Chips>
        {options.map(([v, text]) => (
          <Chip key={v} label={text} selected={v === value} onPress={() => onChange(v)} />
        ))}
      </Chips>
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
      if (id) goBack();
      else router.replace({ pathname: '/goal/[id]', params: { id: saved.id } });
      toast({ message: id ? 'Goal updated' : 'Goal added', kind: 'success' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(false);
    }
  }

  const often = (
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
  );
  const aim = !habit && (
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
  );
  const inUnit = unit ? ` (${unit})` : '';
  const first = (
    <Input
      label={range ? `From${inUnit}` : own && habit ? 'Amount' : `${EVERY[f.period]} ${f.comparator === 'AT_MOST' ? 'limit' : 'target'}${inUnit}`}
      value={f.target}
      onChangeText={(t) => set({ target: t })}
      keyboardType="decimal-pad"
      error={tried ? errors.target : undefined}
      style={!own && styles.amount}
    />
  );
  const amount =
    range || (own && habit) ? (
      <Pair>
        <View style={{ flex: 1 }}>{first}</View>
        <View style={{ flex: 1 }}>
          {range ? (
            <Input
              label={`To${inUnit}`}
              value={f.targetMax}
              onChangeText={(t) => set({ targetMax: t })}
              keyboardType="decimal-pad"
              error={tried ? errors.max : undefined}
              style={!own && styles.amount}
            />
          ) : (
            <Input label="Unit" value={f.unit} onChangeText={(t) => set({ unit: t })} placeholder="times" autoCapitalize="none" maxLength={20} />
          )}
        </View>
      </Pair>
    ) : (
      first
    );

  return (
    <Page
      top={<TopBar label={id ? 'Edit goal' : 'New goal'} onBack={onBack ?? goBack} />}
      header={
        own ? (
          <Mast eyebrow="Custom goal" title={id ? f.title || 'Your goal' : habit ? 'Name\nyour habit' : 'Follow a nutrient'} art="timer" />
        ) : (
          <Mast eyebrow={habit ? 'Count it yourself' : 'From meals'} title={initial.title} art={f.templateId === 'water' || f.templateId === 'fruit' ? 'water' : 'basket'} />
        )
      }
      footer={
        <>
          <Button title={id ? 'Save changes' : 'Add goal'} fullWidth loading={busy} onPress={save} />
          {onBack && <Link title="Choose another" disabled={busy} onPress={onBack} />}
        </>
      }>
      {own && (
        <Input
          label="Goal name"
          value={f.title}
          onChangeText={(t) => set({ title: t })}
          placeholder={habit ? 'Walk after dinner' : followed?.label}
          error={tried ? errors.title : undefined}
          maxLength={40}
        />
      )}
      {own && !id && (
        <Choice
          label="Tracking"
          value={f.kind}
          options={[
            ['HABIT', 'Tick it off'],
            ['NUTRIENT', 'From meals'],
          ]}
          onChange={(kind) => set({ kind })}
        />
      )}
      {own && !habit && !id && (
        <Choice
          label="Nutrient"
          value={f.nutrientKey}
          options={NUTRIENTS.map((n) => [n.key, n.label])}
          onChange={(nutrientKey) => set({ nutrientKey })}
        />
      )}
      {amount}
      {aim}
      {often}
      {f.why && <Text color="muted">{f.why}</Text>}
    </Page>
  );
}

const styles = StyleSheet.create({
  season: { paddingHorizontal: 14, borderRadius: radii.xl, backgroundColor: colors.cream2 },
  amount: { fontFamily: fonts.serif, fontSize: 27, color: colors.burgundy },
});
