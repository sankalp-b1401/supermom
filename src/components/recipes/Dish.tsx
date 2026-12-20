import { Image, type ImageSource } from 'expo-image';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Art, Text } from '@/components/ui';
import { isMadePicture, useRecipePhotoUrl } from '@/lib/recipe-photos';
import { samplePhoto } from '@/lib/sample-photos';
import { colors } from '@/theme/tokens';

const SHADOW = {
  row: '0 6px 12px rgba(42, 26, 30, 0.145)',
  feature: '0 9px 28px rgba(42, 26, 30, 0.44)',
  hero: '0 12px 22px rgba(94, 18, 40, 0.12)',
} as const;

/** A dish as a round plate: the recipe's own photo, or a drawn handi when it has none (never another dish's photo).
 * A picture made by AI is a cut-out: what isn't a round plate (a glass of lassi) stands on cream. */
export function Dish({
  title,
  imageKey,
  source,
  size,
  shadow = 'row',
  style,
}: {
  title: string;
  imageKey?: string | null;
  /** A picture that isn't in Storage yet: one just taken, or a plate the app draws itself. */
  source?: ImageSource | number | null;
  size: number;
  shadow?: keyof typeof SHADOW | 'none';
  style?: StyleProp<ViewStyle>;
}) {
  const sample = samplePhoto(imageKey);
  const stored = useRecipePhotoUrl(imageKey);
  const photo = source ?? sample?.source ?? (stored ? { uri: stored } : null);
  const made = !source && isMadePicture(imageKey);
  const round = { width: size, height: size, borderRadius: size / 2 };
  const lift = photo && shadow !== 'none' ? ({ boxShadow: SHADOW[shadow] } as object) : null;
  return (
    // A new view once the photo arrives: Android draws a shadow that is added later as a square.
    <View key={lift ? 'lifted' : 'flat'} style={[round, lift, made && !!photo && { backgroundColor: colors.cream }, style]}>
      {photo ? (
        <Image
          source={photo}
          style={round}
          contentFit="cover"
          transition={150}
          cachePolicy="memory-disk"
          recyclingKey={imageKey ?? undefined}
          accessibilityLabel={made ? `${title}, picture made by AI` : title}
        />
      ) : (
        <View style={[round, styles.drawn]}>
          <Art name="handi" size={size * 0.92} />
        </View>
      )}
    </View>
  );
}

/** One dish in a list: plate, name, a line of facts, and an action at the end (the heart). */
export function DishRow({
  title,
  meta,
  imageKey,
  onPress,
  right,
  size = 68,
  label,
}: {
  title: string;
  meta?: string;
  imageKey?: string | null;
  onPress?: () => void;
  right?: React.ReactNode;
  size?: number;
  label?: string;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={label ?? (meta ? `${title}, ${meta}` : title)}
        disabled={!onPress}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.65 }]}>
        <Dish title={title} imageKey={imageKey} size={size} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text variant="dish" numberOfLines={2}>
            {title}
          </Text>
          {!!meta && (
            <Text variant="small" color="muted" numberOfLines={1}>
              {meta}
            </Text>
          )}
        </View>
      </Pressable>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  drawn: { backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.line },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13 },
});
