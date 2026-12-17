import { Clock, Heart } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { toast } from '@/components/ui';
import { caloriesPerServing, formatMinutes, toggleFavourite, totalTime, type Recipe } from '@/lib/recipes';
import { colors, radii, spacing, type } from '@/theme/tokens';

import { RecipeArt } from './RecipeArt';

/** Every card's photo is this tall, whatever the recipe. */
export const CARD_IMAGE_HEIGHT = 120;
const FADE_HEIGHT = 44;
const CHIP = 20; // height of the time badge and the heart button

/** One card in the two-column book grid: photo with a time badge and favourite toggle, name, then course · calories per serving. */
export function RecipeCard({ recipe, onPress }: { recipe: Recipe; onPress: () => void }) {
  const time = formatMinutes(totalTime(recipe));
  const kcal = caloriesPerServing(recipe);
  const course = recipe.course?.find(Boolean);
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={recipe.title}
        onPress={onPress}
        style={({ pressed }) => [styles.card, pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }]}>
        <View>
          <RecipeArt title={recipe.title} course={recipe.course} imageKey={recipe.imageKey} height={CARD_IMAGE_HEIGHT} />
          {/* Soft dark fade at the top of the photo so the time badge and heart stay readable on light photos. */}
          <Svg style={styles.fade} width="100%" height={FADE_HEIGHT} pointerEvents="none">
            <Defs>
              <LinearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#000" stopOpacity={0.35} />
                <Stop offset="1" stopColor="#000" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#topFade)" />
          </Svg>
          {time && (
            <View style={styles.badge}>
              <Clock size={9} strokeWidth={1.75} color={colors.white} />
              <Text style={styles.badgeText} allowFontScaling={false}>
                {time}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.body}>
          <Text style={styles.title} numberOfLines={2} allowFontScaling={false}>
            {recipe.title}
          </Text>
          <Text style={styles.meta} numberOfLines={1} allowFontScaling={false}>
            {course ? `${course} · ` : ''}
            {Math.round(kcal)} kcal
          </Text>
        </View>
      </Pressable>
      {/* A sibling of the card button (not inside it), layered over the photo's top-right corner. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={recipe.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
        hitSlop={8}
        onPress={() =>
          toggleFavourite(recipe).catch((e) => toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) }))
        }
        style={({ pressed }) => [styles.fav, pressed && { opacity: 0.8 }]}>
        <Heart
          size={11}
          strokeWidth={1.75}
          color={recipe.isFavorite ? colors.heart : colors.white}
          fill={recipe.isFavorite ? colors.heart : 'transparent'}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  // The outline runs only around the text part (sides and bottom); the photo edge has none.
  card: { flex: 1, borderRadius: radii.lg, overflow: 'hidden' },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  badge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm + CHIP + 4, // leaves room for the heart
    height: CHIP,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.maroonInk,
  },
  fav: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: CHIP,
    height: CHIP,
    borderRadius: CHIP / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.maroonInk,
  },
  badgeText: { fontSize: 10, lineHeight: 12, fontWeight: '500', color: colors.white },
  body: {
    flexGrow: 1,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: colors.line,
    borderBottomLeftRadius: radii.lg,
    borderBottomRightRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: 2,
  },
  title: { ...type.bodyStrong, lineHeight: 20, color: colors.ink },
  meta: { ...type.caption, fontWeight: '400', color: colors.muted },
});
