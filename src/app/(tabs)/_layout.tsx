import { Tabs } from 'expo-router/js-tabs';

import { useGoalCelebration } from '@/components/goals/useGoalCelebration';
import { TabBar } from '@/components/TabBar';
import { colors } from '@/theme/tokens';

/** Bottom tabs. The bar itself (curved bump, raised "Ask" button, Lucide icons) lives in TabBar. */
export default function TabsLayout() {
  useGoalCelebration();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="recipes" options={{ title: 'Recipes' }} />
      <Tabs.Screen name="ask" options={{ title: 'Ask' }} />
      <Tabs.Screen name="log" options={{ title: 'Log' }} />
      <Tabs.Screen name="goals" options={{ title: 'Goals' }} />
    </Tabs>
  );
}
