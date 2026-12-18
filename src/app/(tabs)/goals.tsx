import { router } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { GoalCard } from '@/components/goals/GoalCard';
import { Screen } from '@/components/Screen';
import { ICON_STROKE } from '@/components/TabBar';
import { Button, Card, EmptyState, Skeleton, Text } from '@/components/ui';
import { loadGoals, useGoals } from '@/lib/goals';
import { colors, spacing } from '@/theme/tokens';

const create = () => router.push('/goal/edit');

/** F7 Goals: every goal with where it stands now; habits are checked in with one tap. */
export default function GoalsScreen() {
  const { items, status, error } = useGoals();
  return (
    <Screen
      title="Goals"
      right={
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reminders"
            hitSlop={8}
            onPress={() => router.push('/reminders')}
            style={({ pressed }) => pressed && { opacity: 0.6 }}>
            <Bell size={24} strokeWidth={ICON_STROKE} color={colors.maroon} />
          </Pressable>
          {items.length > 0 && <Button title="New goal" size="sm" icon="add" onPress={create} />}
        </View>
      }>
      {status === 'error' && (
        <Card flat style={{ gap: spacing.sm }}>
          <Text color="muted">{error}</Text>
          <Button title="Try again" size="sm" variant="secondary" onPress={() => void loadGoals()} />
        </Card>
      )}
      {items.length ? (
        items.map((item) => <GoalCard key={item.goal.id} item={item} />)
      ) : status === 'ready' ? (
        <EmptyState
          pose="heart"
          title="No goals yet"
          message="Pick one like 60 g protein a day or 8 glasses of water. I'll count along from what you log."
          actionLabel="New goal"
          onAction={create}
        />
      ) : status !== 'error' ? (
        [0, 1, 2].map((i) => <Skeleton key={i} height={92} />)
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
});
