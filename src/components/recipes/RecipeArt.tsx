import { CakeSlice, Coffee, Cookie, CookingPot, EggFried, Salad, Soup, type LucideIcon } from 'lucide-react-native';
import { Image } from 'expo-image';
import { View, type ViewStyle } from 'react-native';

import { useRecipePhotoUrl } from '@/lib/recipe-photos';
import { samplePhoto } from '@/lib/sample-photos';
import { colors } from '@/theme/tokens';

/** Warm tints behind recipe art (and for recipes without a photo). Picked by title, so a recipe keeps its colour. */
const TINTS = ['#FCE7D4', '#F6D3BD', '#F3E3D3', '#EAF0E4', '#F8EBC8', '#F5DCDC'];

const BY_COURSE: Record<string, LucideIcon> = {
  breakfast: EggFried,
  sweet: CakeSlice,
  dessert: CakeSlice,
  drink: Coffee,
  snack: Cookie,
  side: Salad,
  soup: Soup,
};

/** The course's icon (a cooking pot when there's no match). Kept outside render for the React Compiler. */
function CourseIcon({ course, size }: { course?: (string | null)[] | null; size: number }) {
  const key = (course ?? []).map((c) => c?.toLowerCase()).find((c) => c && BY_COURSE[c]);
  const props = { size, strokeWidth: 1.5, color: colors.orange };
  switch (key && BY_COURSE[key]) {
    case EggFried:
      return <EggFried {...props} />;
    case CakeSlice:
      return <CakeSlice {...props} />;
    case Coffee:
      return <Coffee {...props} />;
    case Cookie:
      return <Cookie {...props} />;
    case Salad:
      return <Salad {...props} />;
    case Soup:
      return <Soup {...props} />;
    default:
      return <CookingPot {...props} />;
  }
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Recipe cover: the photo when there is one (bundled sample, or uploaded to Storage), otherwise a soft tint with a line icon chosen from the course. */
export function RecipeArt({
  title,
  course,
  imageKey,
  height,
  iconSize = 36,
  style,
}: {
  title: string;
  course?: (string | null)[] | null;
  imageKey?: string | null;
  height: number;
  iconSize?: number;
  style?: ViewStyle;
}) {
  const stored = useRecipePhotoUrl(imageKey);
  const source = samplePhoto(imageKey)?.source ?? (stored ? { uri: stored } : null);
  if (source) {
    return (
      <View style={[{ height, backgroundColor: TINTS[hash(title) % TINTS.length], overflow: 'hidden' }, style]}>
        <Image
          source={source}
          style={{ flex: 1 }}
          contentFit="cover"
          transition={150}
          cachePolicy="memory-disk"
          recyclingKey={imageKey ?? undefined}
          accessibilityLabel={title}
        />
      </View>
    );
  }
  return (
    <View
      style={[
        { height, backgroundColor: TINTS[hash(title) % TINTS.length], alignItems: 'center', justifyContent: 'center' },
        style,
      ]}>
      <CourseIcon course={course} size={iconSize} />
    </View>
  );
}
