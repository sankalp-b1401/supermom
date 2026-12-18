import { router } from 'expo-router';
import { ArrowUpRight, Clock, Plus, Users } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, DeepPanel, Skeleton, Text } from '@/components/ui';
import { formatMinutes, totalTime, type Recipe } from '@/lib/recipes';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

import { Dish } from './Dish';

const HEIGHT = 190;
const PLATE = 196;

const MAINS = ['lunch', 'dinner'];
const isMain = (r: Recipe) => (r.course ?? []).some((c) => !!c && MAINS.includes(c.toLowerCase()));

/** Shown whenever it is in the book, for now; clear this to go back to a different dish each day. */
const FEATURED = 'rajma chawal';

/** The featured dish, else one of the user's own recipes for the day: a main dish if the book has one. */
function pickOf(recipes: Recipe[], today: string) {
  const saved = recipes.filter((r) => r.status !== 'DRAFT').sort((a, b) => a.id.localeCompare(b.id));
  const featured = saved.find((r) => r.title.trim().toLowerCase() === FEATURED);
  if (featured) return featured;
  const mains = saved.filter(isMain);
  const from = mains.length ? mains : saved;
  const day = Math.round(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  return from.length ? from[day % from.length] : null;
}

/** Long names and long words step down so they stay beside the plate. */
function nameSize(title: string) {
  const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
  if (longest > 11 || title.length > 34) return 23;
  return longest > 8 || title.length > 18 ? 27 : 34;
}

/** Home's feature: tonight's dish from the book, or the way to save a first one. */
export function TonightsPick({ recipes, today, loading, onSave }: { recipes: Recipe[]; today: string; loading: boolean; onSave: () => void }) {
  const recipe = pickOf(recipes, today);
  if (!recipe && loading) return <Skeleton height={HEIGHT} radius={radii.panel} />;
  const eyebrow = new Date().getHours() < 16 ? 'Today’s pick' : 'Tonight’s pick';
  if (!recipe)
    return (
      <DeepPanel style={styles.panel}>
        <View style={styles.plate} pointerEvents="none">
          <Dish title="" size={PLATE} />
        </View>
        <View style={styles.words}>
          <Text variant="eyebrow" color="orangeSoft">
            Your cookbook
          </Text>
          <Text variant="display" color="white" style={{ fontSize: 30, lineHeight: 35 }}>
            Start with a favourite
          </Text>
          <Button title="Save a recipe" icon={Plus} variant="light" size="sm" style={styles.go} onPress={onSave} />
        </View>
      </DeepPanel>
    );
  const size = nameSize(recipe.title);
  const time = formatMinutes(totalTime(recipe));
  const open = () => router.push({ pathname: '/recipe/[id]', params: { id: recipe.id } });
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${eyebrow}: ${recipe.title}`} onPress={open}>
      <DeepPanel style={styles.panel}>
        <View style={styles.plate} pointerEvents="none">
          <Dish title={recipe.title} imageKey={recipe.imageKey} size={PLATE} shadow="feature" style={{ transform: [{ rotate: '-14deg' }] }} />
        </View>
        <View style={styles.words}>
          <Text variant="eyebrow" color="orangeSoft">
            {eyebrow}
          </Text>
          <Text variant="display" color="white" numberOfLines={4} style={{ fontSize: size, lineHeight: Math.round(size * 1.17) }}>
            {recipe.title}
          </Text>
          <View style={styles.facts}>
            {time && <Clock size={15} strokeWidth={ICON_STROKE} color={colors.cream} />}
            {time && (
              <Text variant="small" color="cream">
                {time}
              </Text>
            )}
            <Users size={15} strokeWidth={ICON_STROKE} color={colors.cream} />
            <Text variant="small" color="cream" accessibilityLabel={`Serves ${recipe.servings}`}>
              {recipe.servings}
            </Text>
          </View>
          <Button title="Cook now" icon={ArrowUpRight} iconAfter variant="light" size="sm" style={styles.go} onPress={open} />
        </View>
      </DeepPanel>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { minHeight: HEIGHT, justifyContent: 'center', paddingVertical: 16 },
  plate: { position: 'absolute', right: -48, top: 0, bottom: 0, justifyContent: 'center' },
  words: { width: '52%', gap: 9 },
  facts: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  go: { alignSelf: 'flex-start' },
});
