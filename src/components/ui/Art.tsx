import { Image } from 'expo-image';
import { View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * The cookbook illustrations. The files are the original drawings with their white paper turned into transparency,
 * which over the app's creams looks the same as blending them with "multiply" (not available on older Android phones).
 */
const ART = {
  handi: require('@/assets/images/art/handi.png'),
  book: require('@/assets/images/art/recipe-book.png'),
  turmeric: require('@/assets/images/art/turmeric.png'),
  envelope: require('@/assets/images/art/envelope.png'),
  cooker: require('@/assets/images/art/pressure-cooker.png'),
  water: require('@/assets/images/art/water-citrus.png'),
  bowls: require('@/assets/images/art/bowls.png'),
  basket: require('@/assets/images/art/vegetable-basket.png'),
  timer: require('@/assets/images/art/timer.png'),
} as const;
export type ArtName = keyof typeof ART;

/** Decoration only: the words beside it say what matters, so screen readers skip it. */
export function Art({ name, size, style }: { name: ArtName; size: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={style}>
      <Image source={ART[name]} style={{ width: size, height: size }} contentFit="contain" />
    </View>
  );
}
