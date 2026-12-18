import { router } from 'expo-router';
import { Bell, Plus } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { GoalRow } from '@/components/goals/GoalRow';
import { Screen, TabTitle } from '@/components/Screen';
import { Art, Button, ClothPanel, Link, Recovery, RoundButton, Row, Skeleton, Text } from '@/components/ui';
import { loadGoals, useGoals, useToday } from '@/lib/goals';

const create = () => router.push('/goal/edit');
const reminders = () => router.push('/reminders');

/** F7 Goals: how many are met today, then every goal with where it stands; habits are counted right here. */
export default function GoalsScreen() {
  const { items, status, error } = useGoals();
  const today = useToday();
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const met = items.filter((i) => i.progress.status === 'ACHIEVED').length;
  return (
    <Screen>
      <TabTitle title="Goals" right={<RoundButton icon={Plus} tone="maroon" label="New goal" onPress={create} />} />
      {items.length ? (
        <>
          <ClothPanel style={styles.summary}>
            <View style={{ flex: 1, gap: 8 }}>
              <Text variant="eyebrow">
                {date.toLocaleDateString('en-IN', { weekday: 'long' })} / {date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </Text>
              <Text variant="display" numberOfLines={1} adjustsFontSizeToFit>
                {met} of {items.length}
              </Text>
              <Text variant="bodyStrong">{items.length === 1 ? 'goal met today' : 'goals met today'}</Text>
            </View>
            <Art name="water" size={130} />
          </ClothPanel>
          <View style={styles.between}>
            <Text variant="heading">Today</Text>
            <Link title="Reminders" icon={Bell} onPress={reminders} />
          </View>
          {items.map((item) => (
            <GoalRow key={item.goal.id} item={item} />
          ))}
          <Button title="New goal" variant="secondary" icon={Plus} fullWidth onPress={create} />
        </>
      ) : status === 'ready' ? (
        <>
          <ClothPanel style={styles.first}>
            <Art name="water" size={160} />
            <View style={{ gap: 6, paddingTop: 44 }}>
              <Text variant="title" align="center">
                One habit at a time
              </Text>
              <Text color="muted" align="center">
                Start a goal you can count yourself or let your meal diary track it.
              </Text>
            </View>
            <Button title="Choose a goal" icon={Plus} onPress={create} />
          </ClothPanel>
          <Row icon={Bell} title="Reminders" note="Manage your schedule" onPress={reminders} />
        </>
      ) : status === 'error' ? (
        <Recovery art="water" title="Goals unavailable" message={error ?? 'Check your connection and try again.'} onRetry={() => void loadGoals()} />
      ) : (
        <>
          <Skeleton height={164} radius={22} />
          <Skeleton height={26} style={{ width: '32%' }} />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={102} radius={18} />
          ))}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 24, paddingHorizontal: 20, minHeight: 164 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  first: { minHeight: 530, alignItems: 'center', justifyContent: 'center', gap: 18, paddingVertical: 28, paddingHorizontal: 26 },
});
