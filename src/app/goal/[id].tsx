import { router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, Lightbulb } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CheckIn, streakText } from '@/components/goals/GoalRow';
import { History } from '@/components/goals/History';
import { GoalSuggestions } from '@/components/goals/Suggestions';
import { GoalReminders } from '@/components/goals/Reminders';
import { goBack, Page, TopBar } from '@/components/Page';
import { Button, Confirm, DeepPanel, Link, Meter, Notice, Recovery, Skeleton, Text, toast } from '@/components/ui';
import { deleteGoal, isMicro, num, PERIOD_NOW, progressText, TEMPLATES, useGoals, useToday } from '@/lib/goals';

const LONG_UNIT: Record<string, string> = { g: 'grams', kcal: 'calories' };
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One goal: where it stands, its history, its reminders. A habit is counted here; a nutrient comes from the meals. */
export default function GoalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { items, status } = useGoals();
  const today = useToday();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const item = items.find((i) => i.goal.id === id);

  if (!item)
    return (
      <Page top={<TopBar label="Goals" />}>
        {status === 'ready' || status === 'error' ? (
          <Recovery
            art="water"
            title="Goal unavailable"
            message="It may have been deleted."
            retryTitle="See my goals"
            onRetry={() => router.navigate('/goals')}
          />
        ) : (
          <>
            <Skeleton height={210} radius={26} />
            <Skeleton height={26} style={{ width: '40%' }} />
            <Skeleton height={110} />
          </>
        )}
      </Page>
    );

  const { goal, progress: p } = item;
  const habit = goal.kind === 'HABIT';
  const period = goal.period ?? 'DAILY';
  const unit = goal.unit ? ` ${goal.unit}` : '';
  const why = TEMPLATES.find((t) => t.templateId === goal.templateId)?.why;
  const pace = goal.comparator !== 'AT_MOST' && (p.status === 'ON_TRACK' || p.status === 'BEHIND') && p.expectedByNow > 0;
  const target = goal.comparator === 'RANGE' ? `${num(goal.target)}–${num(goal.targetMax ?? goal.target)}` : num(goal.target);

  async function remove() {
    setBusy(true);
    try {
      await deleteGoal(goal.id);
      setConfirm(false);
      goBack();
      toast({ kind: 'success', message: 'Goal deleted' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <Page
        top={
          <TopBar
            label={goal.title}
            right={<Link title="Edit" onPress={() => router.push({ pathname: '/goal/edit', params: { id: goal.id } })} />}
          />
        }>
        <DeepPanel style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text variant="eyebrow" color="orangeSoft">
              {goal.title} / {PERIOD_NOW[period]}
            </Text>
            <Text variant="display" color="background" numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${num(p.current)} of ${target}${unit}`}>
              {num(p.current)} / {target}
            </Text>
            <Text variant="small" color="orangeSoft">
              {[goal.unit && (LONG_UNIT[goal.unit] ?? goal.unit), !habit && 'From meals', streakText(item)].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Meter dark progress={p.current / p.target} label={goal.title} />
          <Text variant="small" color="orangeSoft">
            {progressText(goal, p)}
            {pace ? `. An even pace would be ${num(p.expectedByNow)}${unit} by now.` : ''}
          </Text>
          {habit ? (
            <View style={styles.between}>
              <Text variant="bodyStrong" color="background">
                {capital(goal.unit || 'Count')}
              </Text>
              <CheckIn item={item} />
            </View>
          ) : (
            <Link title="View meals" color="background" iconAfter={ArrowRight} onPress={() => router.navigate('/log')} />
          )}
        </DeepPanel>

        <History item={item} today={today} target={`${goal.comparator === 'AT_MOST' ? 'Limit' : 'Target'} ${target}${unit}`} />
        <GoalReminders goal={goal} />
        {why && <Notice icon={Lightbulb}>{why}</Notice>}
        {isMicro(goal.nutrientKey) && (
          <Text variant="small" color="muted">
            Vitamins and minerals are estimates: some foods have no reference data, so the real amount may be a little higher.
          </Text>
        )}
        <GoalSuggestions item={item} all={items} today={today} />
        <Button title="Delete goal" variant="danger" fullWidth onPress={() => setConfirm(true)} />
      </Page>
      <Confirm
        visible={confirm}
        title="Delete goal?"
        message={
          habit
            ? `Your ${goal.title.toLowerCase()} check-ins and reminders will be deleted too.`
            : `Your ${goal.title.toLowerCase()} reminders will be deleted too. Your logged meals stay.`
        }
        keep="Keep goal"
        action="Delete goal"
        busy={busy}
        onKeep={() => setConfirm(false)}
        onConfirm={() => void remove()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
