import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Mascot } from '@/components/Mascot';
import { Button, Card, Chip, Text } from '@/components/ui';
import { useToday } from '@/lib/goals';
import { useRecipeBook } from '@/lib/recipes';
import { drinkOfDay, inSeason, isWinter, nextFestival, produceOfWeek, regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { colors, spacing } from '@/theme/tokens';

type Slide = { key: string; title: string; text: string; ask: string };

const ask = (q: string) => router.push({ pathname: '/chat/[id]', params: { id: 'new', q } });
const inDays = (n: number) => (n === 0 ? 'is today' : n === 1 ? 'is tomorrow' : `is in ${n} days`);

/**
 * Home's Winter Kitchen card: what's in season, the next festival, and a warm drink, taking turns each time Home opens
 * (the dots switch by hand), over one-tap questions for Supermom.
 */
export function WinterCard() {
  const { profile } = useSession();
  const today = useToday();
  const { items } = useRecipeBook();
  const region = regionOf(profile?.homeCuisine);
  const [turn, setTurn] = useState(-1);
  useFocusEffect(useCallback(() => setTurn((t) => t + 1), [setTurn]));

  const winter = isWinter(today);
  const festival = nextFestival(today, region);
  const slides = useMemo(() => {
    const out: Slide[] = [];
    const fresh = produceOfWeek(today, region);
    if (fresh) {
      const name = fresh.local && !fresh.name.toLowerCase().includes(fresh.local) ? `${fresh.name} (${fresh.local})` : fresh.name;
      out.push({
        key: 'produce',
        title: `In season: ${name}`,
        text: `Good for ${fresh.dish}.`,
        ask: `${name} is in season. What should I make with it?`,
      });
    }
    if (festival) {
      out.push({
        key: 'festival',
        title: `${festival.name} ${inDays(festival.daysAway)}`,
        text: `How about ${festival.dishes.slice(0, 2).join(' or ')}?`,
        ask: `What should I make for ${festival.name}?`,
      });
    }
    if (winter) {
      const drink = drinkOfDay(today);
      out.push({ key: 'drink', title: `Warm drink: ${drink.name}`, text: drink.note, ask: `How do I make ${drink.name}?` });
    }
    return out;
  }, [today, region, festival, winter]);

  const seasonal = useMemo(
    () => items.filter((r) => r.status !== 'DRAFT' && inSeason(r, today, region).length).length,
    [items, today, region],
  );

  if (!slides.length) return null;
  const at = Math.max(turn, 0) % slides.length;
  const slide = slides[at];
  const prompts = [
    { label: 'Mom’s kitchen', q: `I miss home food. Suggest a home-style ${winter ? 'winter ' : ''}lunch.` },
    { label: 'Guests are coming', q: 'Guests are coming on short notice. What can I make?' },
    { label: winter ? 'Warm in 15 minutes' : 'Ready in 15 minutes', q: `Something ${winter ? 'warm' : 'quick'} in 15 minutes` },
    ...(festival ? [{ label: `Sweet for ${festival.name}`, q: `A festive sweet for ${festival.name}` }] : []),
  ];

  return (
    <Card flat tone="cream" style={{ gap: spacing.md }}>
      <View style={styles.head}>
        <Mascot size={44} avatar />
        <View style={{ flex: 1 }}>
          <Text variant="small" color="muted" style={{ fontWeight: '600' }}>
            {winter ? 'Winter Kitchen ❄️' : 'Seasonal Kitchen'}
          </Text>
          <Text variant="bodyStrong">{slide.title}</Text>
          <Text variant="small" color="muted">
            {slide.text}
          </Text>
        </View>
        <Button title="Ask" size="sm" onPress={() => ask(slide.ask)} />
      </View>

      {slides.length > 1 && (
        <View style={styles.dots}>
          {slides.map((s, i) => (
            <Pressable
              key={s.key}
              accessibilityRole="button"
              accessibilityLabel={s.title}
              accessibilityState={{ selected: i === at }}
              hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
              onPress={() => setTurn(i)}
              style={styles.dotBox}>
              <View style={[styles.dot, i === at && styles.dotOn]} />
            </Pressable>
          ))}
        </View>
      )}

      <View style={styles.prompts}>
        {prompts.map((p) => (
          <Chip key={p.label} label={p.label} onPress={() => ask(p.q)} />
        ))}
      </View>

      {seasonal > 0 && (
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => router.navigate({ pathname: '/recipes', params: { season: String(Date.now()) } })}>
          <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
            {seasonal === 1 ? '1 recipe in your book is in season' : `${seasonal} recipes in your book are in season`}
          </Text>
        </Pressable>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dots: { flexDirection: 'row', justifyContent: 'center' },
  dotBox: { paddingHorizontal: 4 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.line },
  dotOn: { backgroundColor: colors.maroon },
  prompts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
