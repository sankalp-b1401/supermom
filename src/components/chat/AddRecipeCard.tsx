import { router } from 'expo-router';
import { BookPlus } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Button, Text } from '@/components/ui';
import type { AddRecipe } from '@/lib/agent';
import { colors, radii } from '@/theme/tokens';

/** ADD_RECIPE: takes the cook's own recipe from the chat to the add-recipe screen, or opens it empty. */
export function AddRecipeCard({ recipe: { ready, link, text } }: { recipe: AddRecipe }) {
  return (
    <View style={styles.card}>
      <Text variant="label" color="maroon">
        {ready ? 'Your recipe is ready to add' : 'Add your recipe'}
      </Text>
      <Text variant={ready ? 'body' : 'small'} color={ready ? undefined : 'muted'} numberOfLines={3}>
        {ready ? (link ?? text) : 'Say it, paste a link, take a photo or type it.'}
      </Text>
      <Button
        title={ready ? 'Add to my book' : 'Add a recipe'}
        icon={BookPlus}
        fullWidth
        onPress={() => router.push({ pathname: '/recipe/import', params: ready ? { given: link ?? text } : {} })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 14, borderRadius: radii.xl, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.cream2 },
});
