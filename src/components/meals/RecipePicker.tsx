import { Search } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Dish } from '@/components/recipes/Dish';
import { Button, Input, Sheet, Skeleton, Text } from '@/components/ui';
import { caloriesPerServing, loadAllPages, loadFirstPage, matches, NO_FILTER, useRecipeBook, type Recipe } from '@/lib/recipes';
import { colors, radii } from '@/theme/tokens';

/** Picks a recipe from the book, to log it. */
export function RecipePicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (r: Recipe) => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="From your cookbook" scroll={false}>
      {visible && <Picker onPick={onPick} />}
    </Sheet>
  );
}

function Picker({ onPick }: { onPick: (r: Recipe) => void }) {
  const book = useRecipeBook();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');
  useEffect(() => {
    void (book.status === 'idle' ? loadFirstPage() : loadAllPages());
    // Only when the picker opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const found = book.items.filter((r) => r.status !== 'DRAFT' && matches(r, { ...NO_FILTER, query }));
  return (
    <>
      <Input
        icon={Search}
        accessibilityLabel="Search your recipes"
        value={query}
        onChangeText={setQuery}
        placeholder="Search dishes or ingredients"
        autoCorrect={false}
      />
      <FlatList
        data={found}
        numColumns={2}
        keyExtractor={(r) => r.id}
        style={{ height: height * 0.62, flexShrink: 1 }}
        columnWrapperStyle={{ gap: 12 }}
        contentContainerStyle={{ gap: 12 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          book.status === 'error' ? (
            <View style={{ gap: 14 }}>
              <Text color="muted">Your cookbook didn’t load.</Text>
              <Button title="Try again" variant="secondary" fullWidth onPress={() => void loadFirstPage()} />
            </View>
          ) : book.status === 'loading' || book.status === 'loadingMore' ? (
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Skeleton height={166} radius={radii.xl} />
              </View>
              <View style={{ flex: 1 }}>
                <Skeleton height={166} radius={radii.xl} />
              </View>
            </View>
          ) : (
            <Text color="muted" align="center" style={{ paddingVertical: 32 }}>
              {query ? 'Nothing in your book matches.' : 'Your cookbook is empty. Save a recipe first.'}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick(item)}
            style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.cream }]}>
            <Dish title={item.title} imageKey={item.imageKey} size={72} />
            <Text variant="bodyStrong" align="center" numberOfLines={2}>
              {item.title}
            </Text>
            <Text variant="small" color="muted">
              {item.nutrition?.perServing ? `${Math.round(caloriesPerServing(item))} kcal` : 'No nutrition yet'}
            </Text>
          </Pressable>
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    maxWidth: '50%',
    minHeight: 166,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 13,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
});
