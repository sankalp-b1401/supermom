import { Stack } from 'expo-router';

import { colors } from '@/theme/tokens';

// Signed-out users land on the welcome screen.
export const unstable_settings = { initialRouteName: 'welcome' };

export default function PublicLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
