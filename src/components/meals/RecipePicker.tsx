import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { Input, Sheet, Text } from '@/components/ui';
import { caloriesPerServing, loadAllPages, loadFirstPage, matches, NO_FILTER, useRecipeBook, type Recipe } from '@/lib/recipes';
import { colors, spacing } from '@/theme/tokens';

/** Picks a recipe from the book, to log it. */
export function RecipePicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (r: Recipe) => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="What did you eat?">
      {visible && <Picker onPick={onPick} />}
    </Sheet>
  );
}

function Picker({ onPick }: { onPick: (r: Recipe) => void }) {
  const book = useRecipeBook();
  const [query, setQuery] = useState('');
  useEffect(() => {
    void (book.status === 'idle' ? loadFirstPage() : loadAllPages());
    // Only when the picker opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const found = book.items.filter((r) => r.status !== 'DRAFT' && matches(r, { ...NO_FILTER, query }));
  return (
    <View style={{ gap: spacing.sm }}>
      <Input value={query} onChangeText={setQuery} placeholder="Search your recipes" autoCorrect={false} />
      <FlatList
        data={found}
        keyExtractor={(r) => r.id}
        style={{ height: 340 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          book.status === 'loading' || book.status === 'loadingMore' ? (
            <ActivityIndicator color={colors.maroon} style={{ margin: spacing.xl }} />
          ) : (
            <Text color="muted" align="center" style={{ margin: spacing.xl }}>
              {query ? 'Nothing in your book matches.' : 'Your recipe book is empty.'}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick(item)}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.cream2 }]}>
            <Text style={{ flex: 1 }} numberOfLines={1}>
              {item.title}
            </Text>
            <Text variant="small" color="muted">
              {item.nutrition?.perServing ? `${Math.round(caloriesPerServing(item))} kcal` : ''}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
});
