import { router } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AskBox } from '@/components/AskBox';
import { HomeGoalsSection } from '@/components/goals/HomeGoalsSection';
import { MealsStrip } from '@/components/meals/DayTotals';
import { MethodShortcuts, SaveRecipeSheet, useMethods } from '@/components/recipes/Methods';
import { TonightsPick } from '@/components/recipes/TonightsPick';
import { Screen } from '@/components/Screen';
import { WinterCard } from '@/components/WinterCard';
import { Avatar, Link, Text } from '@/components/ui';
import { useGoals, useToday } from '@/lib/goals';
import { dayNutrients, useMealDay } from '@/lib/meals';
import { loadFirstPage, useRecipeBook } from '@/lib/recipes';
import { useSession } from '@/providers/SessionProvider';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
}

/** Home: tonight's dish, the four ways to save a recipe, today's meals, a seasonal idea, their goals, and Ask at the bottom. */
export default function HomeScreen() {
  const { profile } = useSession();
  const today = useToday();
  const day = useMealDay(today);
  const { items: goals } = useGoals();
  const book = useRecipeBook();
  const methods = useMethods();
  const [saving, setSaving] = useState(false);
  const first = profile?.displayName?.trim().split(/\s+/)[0];
  const now = new Date();
  const date = `${now.toLocaleDateString('en-IN', { weekday: 'long' })} / ${now.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}`;

  useEffect(() => {
    if (book.status === 'idle') void loadFirstPage();
  }, [book.status]);

  return (
    <Screen dock={<AskBox />}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="eyebrow">{date}</Text>
          <Text variant="greeting" accessibilityRole="header">
            {greeting()}
            {first ? `, ${first}` : ''}.
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Profile" onPress={() => router.push('/settings')}>
          <Avatar name={first} />
        </Pressable>
      </View>

      <TonightsPick
        recipes={book.items}
        today={today}
        loading={book.status === 'idle' || book.status === 'loading'}
        onSave={() => setSaving(true)}
      />

      <View style={styles.between}>
        <Text variant="heading" accessibilityRole="header">
          Save a recipe
        </Text>
        <Link title="All ways" label="All ways to save a recipe" iconAfter={ArrowRight} onPress={() => setSaving(true)} />
      </View>
      <MethodShortcuts onPick={methods.open} unfinished={methods.unfinished} />

      <MealsStrip nutrients={dayNutrients(day?.logs)} goals={goals} />

      <WinterCard />

      <HomeGoalsSection />

      <SaveRecipeSheet visible={saving} onClose={() => setSaving(false)} onPick={methods.open} unfinished={methods.unfinished} />
      {methods.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, marginBottom: -6 },
});
