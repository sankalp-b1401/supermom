import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { ProgressRing, Text } from '@/components/ui';
import type { NutritionGap } from '@/lib/agent';
import { amountOf, num, PERIOD_NOW } from '@/lib/goals';
import { colors, spacing } from '@/theme/tokens';

import { cardBox } from './cardStyle';

/** NUTRITION_GAP: how far a goal was when Supermom answered. Tap for the goal itself, which is always up to date. */
export function GapCard({ gap, onOpen }: { gap: NutritionGap; onOpen: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${gap.title}: ${amountOf(gap.remaining, gap.unit)} to go. Open the goal`}
      onPress={onOpen}
      style={({ pressed }) => [cardBox, styles.card, pressed && { backgroundColor: colors.cream2 }]}>
      <ProgressRing progress={gap.current / gap.target} size={52} stroke={6} color="orange" />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" color="maroonInk">
          {amountOf(gap.remaining, gap.unit)} {gap.title.toLowerCase()} to go
        </Text>
        <Text variant="small" color="muted">
          {num(gap.current)} of {amountOf(gap.target, gap.unit)} {PERIOD_NOW[gap.period]}
        </Text>
      </View>
      <ChevronRight size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
});
