import { router, useIsFocused } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { Art, Text, type ArtName } from '@/components/ui';
import { useToday } from '@/lib/goals';
import { drinkOfDay, isWinter, nextFestival, produceOfWeek, regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { colors, ICON_STROKE, radii, spacing } from '@/theme/tokens';

const TURN_MS = 3500;
const SETTLE_MS = 700; // the slide to the next card is over by then

type Slide = { key: string; art: ArtName; title: string; action: string; ask: string };

const ask = (q: string) => router.push({ pathname: '/chat/[id]', params: { id: 'new', q } });
const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/**
 * Home's seasonal ideas: what's in season, the next festival, and a warm drink. The
 * cards sit side by side: swipe, tap a dot, or let them take turns. They stay put for someone who asked for less motion.
 */
export function WinterCard() {
  const { profile } = useSession();
  const today = useToday();
  const region = regionOf(profile?.homeCuisine);
  const focused = useIsFocused();
  const still = useReducedMotion();
  const pager = useRef<ScrollViewInstance>(null);
  const width = useWindowDimensions().width - 2 * spacing.gutter;
  const [page, setPage] = useState(0);
  const [held, setHeld] = useState(false); // a finger is on it

  const winter = isWinter(today);
  const festival = nextFestival(today, region);
  const slides: Slide[] = [];
  const fresh = produceOfWeek(today, region);
  if (fresh) {
    const turmeric = fresh.name === 'Fresh turmeric';
    slides.push({
      key: 'produce',
      art: turmeric ? 'turmeric' : 'basket', // the turmeric drawing is only for turmeric
      title: fresh.name,
      action: `Try ${fresh.dish.split(' or ')[0]}`,
      ask: `${fresh.name}${fresh.local ? ` (${fresh.local})` : ''} is in season. What should I make with it?`,
    });
  }
  if (festival) {
    slides.push({
      key: 'festival',
      art: 'bowls',
      title: `${festival.name} ${inDays(festival.daysAway)}`,
      action: `Try ${festival.dishes[0]}`,
      ask: `What should I make for ${festival.name}?`,
    });
  }
  if (winter) {
    const drink = drinkOfDay(today);
    slides.push({ key: 'drink', art: 'handi', title: drink.name, action: 'Make a warm cup', ask: `How do I make ${drink.name}?` });
  }

  const count = slides.length;
  const at = page % Math.max(count, 1);
  // The first card again after the last one, so going round is one step forward; once there, it swaps to the real first.
  const pages = count > 1 ? [...slides, { ...slides[0], key: 'again' }] : slides;
  const show = (i: number) => {
    setPage(i);
    pager.current?.scrollTo({ x: i * width, animated: !still });
  };
  useEffect(() => {
    if (!focused || still || held || count < 2) return;
    const wrapped = page >= count;
    const t = setTimeout(
      () => {
        const next = wrapped ? 0 : page + 1;
        setPage(next);
        pager.current?.scrollTo({ x: next * width, animated: !wrapped });
      },
      wrapped ? SETTLE_MS : TURN_MS,
    );
    return () => clearTimeout(t);
  }, [focused, still, held, count, page, width]);

  const settle = (x: number) => {
    const i = Math.round(x / width);
    if (count > 1 && i >= count) pager.current?.scrollTo({ x: 0, animated: false });
    setPage(i >= count ? 0 : Math.max(0, i));
  };

  if (!count) return null;

  return (
    <View>
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => setHeld(true)}
        onScrollEndDrag={() => setHeld(false)}
        onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.x)}
        style={styles.pager}>
        {pages.map((slide) => (
          <Pressable
            key={slide.key}
            accessibilityRole="button"
            accessibilityElementsHidden={slide.key === 'again'}
            importantForAccessibility={slide.key === 'again' ? 'no-hide-descendants' : 'auto'}
            accessibilityLabel={`${slide.title}. ${slide.action}`}
            onPress={() => ask(slide.ask)}
            style={({ pressed }) => [styles.card, { width }, pressed && { opacity: 0.85 }]}>
            <Art name={slide.art} size={96} />
            <View style={{ flex: 1, gap: 6 }}>
              <Text variant="eyebrow">{winter ? 'Winter kitchen' : 'In season'}</Text>
              <Text variant="heading" numberOfLines={2}>
                {slide.title}
              </Text>
              <View style={styles.action}>
                <Text variant="label" color="maroon" style={{ flexShrink: 1 }} numberOfLines={2}>
                  {slide.action}
                </Text>
                <ArrowRight size={16} strokeWidth={ICON_STROKE} color={colors.maroon} />
              </View>
            </View>
          </Pressable>
        ))}
      </ScrollView>
      {slides.length > 1 && (
        <View style={styles.dots}>
          {slides.map((s, i) => (
            <Pressable
              key={s.key}
              accessibilityRole="button"
              accessibilityLabel={`Show ${s.title}`}
              accessibilityState={{ selected: i === at }}
              hitSlop={{ top: 14, bottom: 14, left: 5, right: 5 }}
              onPress={() => show(i)}
              style={styles.dotBox}>
              <View style={[styles.dot, i === at && styles.dotOn]} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pager: { borderRadius: radii.xl, backgroundColor: colors.cream },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 126,
    paddingVertical: 15,
    paddingLeft: 15,
    paddingRight: 18,
  },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  dots: { position: 'absolute', right: 13, bottom: 12, flexDirection: 'row' },
  dotBox: { paddingHorizontal: 3 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.outline },
  dotOn: { backgroundColor: colors.maroon },
});
