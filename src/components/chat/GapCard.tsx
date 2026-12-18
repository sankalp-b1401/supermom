import { ArrowRight } from 'lucide-react-native';
import { View } from 'react-native';

import { Link, Meter, Text } from '@/components/ui';
import type { NutritionGap } from '@/lib/agent';
import { amountOf, num, PERIOD_NOW } from '@/lib/goals';

/** NUTRITION_GAP: how far a goal was when Supermom answered. The goal's own page is always up to date. */
export function GapCard({ gap, onOpen }: { gap: NutritionGap; onOpen: () => void }) {
  const name = gap.title.toLowerCase();
  return (
    <View style={{ gap: 14 }}>
      <Text variant="heading">{gap.remaining > 0 ? `${amountOf(gap.remaining, gap.unit)} to go` : 'Goal met'}</Text>
      <Meter progress={gap.current / gap.target} color={gap.remaining > 0 ? 'orange' : 'ok'} label={gap.title} />
      <Text color="muted">
        {gap.title}: {num(gap.current)} of {amountOf(gap.target, gap.unit)} {PERIOD_NOW[gap.period]}.
      </Text>
      <Link title={`View ${name} goal`} iconAfter={ArrowRight} onPress={onOpen} />
    </View>
  );
}
