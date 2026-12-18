import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronDown, Clock, Heart, Leaf, Plus, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { CodeSheet } from '@/components/recipes/CodeSheet';
import { RecipeArt } from '@/components/recipes/RecipeArt';
import { CARD_IMAGE_HEIGHT, RecipeCard } from '@/components/recipes/RecipeCard';
import { ADD_OPTIONS, UnfinishedDot, useAddOption } from '@/components/AddRecipeCard';
import { useToday } from '@/lib/goals';
import { isImportMode } from '@/lib/imports';
import { Screen } from '@/components/Screen';
import { regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { syncSampleRecipes } from '@/lib/sample-recipes';
import { ICON_STROKE, useTabBarInset } from '@/components/TabBar';
import { Button, EmptyState, Sheet, Skeleton, Text } from '@/components/ui';
import { FilterPanel, OptionRow } from '@/components/recipes/FilterPanel';
import {
  NO_FILTER,
  TIME_RANGES,
  facets,
  isFiltering,
  loadAllPages,
  loadFirstPage,
  loadNextPage,
  matches,
  needsWholeBook,
  panelCount,
  sortRecipes,
  useRecipeBook,
  type BookFilter,
  type Recipe,
} from '@/lib/recipes';
import { colors, radii, spacing, type } from '@/theme/tokens';

/** A filter chip. Selected chips are filled; tapping again clears it. */
function FilterChip({
  label,
  on,
  onPress,
  icon,
  dropdown,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  icon?: React.ReactNode;
  dropdown?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, on ? styles.chipOn : styles.chipOff, pressed && { opacity: 0.8 }]}>
      {icon}
      <Text variant="small" color={on ? 'maroonInk' : 'ink'} style={on && { fontWeight: '700' }}>
        {label}
      </Text>
      {dropdown && <ChevronDown size={14} strokeWidth={2} color={on ? colors.maroonInk : colors.muted} />}
    </Pressable>
  );
}

/** The cooking-time dropdown under the Time chip: the same choices as in the full panel. */
function TimeSheet({
  visible,
  value,
  onApply,
  onClose,
}: {
  visible: boolean;
  value: string[];
  onApply: (times: string[]) => void;
  onClose: () => void;
}) {
  // Remounted each time it opens (see its key below), so the draft starts from the current choice.
  const [draft, setDraft] = useState(value);
  return (
    <Sheet visible={visible} onClose={onClose} title="Cooking time">
      <View style={{ marginHorizontal: -spacing.lg }}>
        {TIME_RANGES.map((r) => (
          <OptionRow
            key={r.id}
            kind="check"
            label={r.label}
            on={draft.includes(r.id)}
            onPress={() => setDraft((d) => (d.includes(r.id) ? d.filter((x) => x !== r.id) : [...d, r.id]))}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg }}>
        <Button title="Clear" variant="secondary" onPress={() => onApply([])} style={{ flex: 1 }} />
        <Button title="Apply" onPress={() => onApply(draft)} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}

function GridSkeleton() {
  return (
    <View style={{ gap: spacing.md }}>
      {[0, 1].map((row) => (
        <View key={row} style={{ flexDirection: 'row', gap: spacing.md }}>
          {[0, 1].map((c) => (
            <View key={c} style={[styles.skelCard]}>
              <Skeleton height={CARD_IMAGE_HEIGHT} radius={0} />
              <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, gap: 6 }}>
                <Skeleton height={14} width="85%" />
                <Skeleton height={12} width="40%" />
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** Drafts from imports (F3) wait here for review before they join the book. */
function DraftsStrip({ drafts }: { drafts: Recipe[] }) {
  if (!drafts.length) return null;
  return (
    <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
      <Text variant="heading" color="maroonInk">
        Review drafts ({drafts.length})
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {drafts.map((d) => (
          <Pressable
            key={d.id}
            onPress={() => router.push({ pathname: '/recipe/edit', params: { id: d.id } })}
            style={styles.draft}>
            <RecipeArt title={d.title} course={d.course} imageKey={d.imageKey} height={56} iconSize={22} style={{ borderRadius: radii.sm }} />
            <Text variant="small" numberOfLines={2} style={{ fontWeight: '600' }}>
              {d.title}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export default function RecipesScreen() {
  const book = useRecipeBook();
  const tabInset = useTabBarInset();
  const [filter, setFilter] = useState<BookFilter>(NO_FILTER);
  const today = useToday();
  const region = regionOf(useSession().profile?.homeCuisine);
  // Home's "in season" link: each tap sends a new value, and shows just those recipes.
  const { season } = useLocalSearchParams<{ season?: string }>();
  const [seenSeason, setSeenSeason] = useState<string>();
  if (season && season !== seenSeason) {
    setSeenSeason(season);
    setFilter({ ...NO_FILTER, inSeason: true });
  }
  const [adding, setAdding] = useState(false);
  const [enteringCode, setEnteringCode] = useState(false);
  const addOption = useAddOption(); // the red dots, and continue-or-new for an unfinished chat
  const [panelOpen, setPanelOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (book.status === 'idle') void loadFirstPage();
  }, [book.status]);

  // Development only: keep exactly the 5 sample recipes in the book (see syncSampleRecipes).
  useEffect(() => {
    if (__DEV__ && book.status === 'ready') syncSampleRecipes().catch(() => {});
  }, [book.status]);

  const filtering = isFiltering(filter);
  const wholeBook = needsWholeBook(filter);
  // Search, filters and sorting run on the device, so make sure the whole book is loaded while one is active.
  useEffect(() => {
    if (wholeBook && !book.loadedAll && book.status === 'ready') void loadAllPages();
  }, [wholeBook, book.loadedAll, book.status]);

  const saved = useMemo(() => book.items.filter((r) => r.status !== 'DRAFT'), [book.items]);
  const drafts = useMemo(() => book.items.filter((r) => r.status === 'DRAFT'), [book.items]);
  const shown = useMemo(
    () => sortRecipes(filtering ? saved.filter((r) => matches(r, filter, today, region)) : saved, filter.sort),
    [saved, filter, filtering, today, region],
  );
  const options = useMemo(() => facets(saved), [saved]);

  const patch = (p: Partial<BookFilter>) => setFilter((f) => ({ ...f, ...p }));
  const inPanel = panelCount(filter);
  const timeLabel =
    filter.times.length === 1
      ? TIME_RANGES.find((r) => r.id === filter.times[0])!.label
      : filter.times.length
        ? `Time (${filter.times.length})`
        : 'Cooking time';

  const refresh = async () => {
    setRefreshing(true);
    await loadFirstPage();
    setRefreshing(false);
  };

  const count = book.loadedAll ? `${saved.length} ${saved.length === 1 ? 'recipe' : 'recipes'}` : undefined;
  const firstLoad = book.status === 'loading' && !book.items.length;
  const searchingRest = wholeBook && !book.loadedAll;

  return (
    <Screen
      title="My recipes"
      subtitle={count}
      scroll="bare"
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add a recipe"
          onPress={() => setAdding(true)}
          style={({ pressed }) => [styles.addBtn, pressed && { backgroundColor: colors.maroonInk }]}>
          <Plus size={22} strokeWidth={2} color={colors.white} />
          {Object.keys(addOption.unfinished).length > 0 && (
            <UnfinishedDot style={{ position: 'absolute', top: 0, right: 0 }} />
          )}
        </Pressable>
      }>
      {/* Search + filters stay put while the grid scrolls. */}
      <View style={styles.top}>
        <View style={styles.search}>
          <Search size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
          <TextInput
            value={filter.query}
            onChangeText={(query) => patch({ query })}
            placeholder="Search by dish or ingredient"
            placeholderTextColor={colors.muted}
            selectionColor={colors.maroon}
            returnKeyType="search"
            accessibilityLabel="Search recipes"
            style={styles.searchInput}
          />
          {!!filter.query && (
            <Pressable accessibilityLabel="Clear search" hitSlop={8} onPress={() => patch({ query: '' })}>
              <X size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
            </Pressable>
          )}
        </View>
        <View style={styles.chips}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={inPanel ? `Filters and sort, ${inPanel} set` : 'Filters and sort'}
            onPress={() => setPanelOpen(true)}
            style={({ pressed }) => [styles.filterBtn, inPanel > 0 && styles.chipOn, pressed && { opacity: 0.8 }]}>
            <SlidersHorizontal size={18} strokeWidth={ICON_STROKE} color={inPanel ? colors.maroonInk : colors.ink} />
            {inPanel > 0 && (
              <View style={styles.badge}>
                <Text variant="caption" color="white">
                  {inPanel}
                </Text>
              </View>
            )}
          </Pressable>
          <View style={styles.divider} />
          <FilterChip
            label="Favourites"
            on={filter.favourites}
            onPress={() => patch({ favourites: !filter.favourites })}
            icon={
              <Heart
                size={14}
                strokeWidth={2}
                color={filter.favourites ? colors.heart : colors.muted}
                fill={filter.favourites ? colors.heart : 'transparent'}
              />
            }
          />
          <FilterChip
            label="In season"
            on={filter.inSeason}
            onPress={() => patch({ inSeason: !filter.inSeason })}
            icon={<Leaf size={14} strokeWidth={2} color={filter.inSeason ? colors.maroonInk : colors.muted} />}
          />
          <FilterChip
            label={timeLabel}
            on={filter.times.length > 0}
            onPress={() => setTimeOpen(true)}
            icon={<Clock size={14} strokeWidth={2} color={filter.times.length ? colors.maroonInk : colors.muted} />}
            dropdown
          />
        </View>
      </View>

      <FlatList
        data={firstLoad ? [] : shown}
        keyExtractor={(r) => r.id}
        numColumns={2}
        columnWrapperStyle={{ gap: spacing.md }}
        contentContainerStyle={[styles.list, { paddingBottom: tabInset + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderItem={({ item }) => (
          <View style={{ flex: 1, maxWidth: '50%' }}>
            <RecipeCard recipe={item} onPress={() => router.push({ pathname: '/recipe/[id]', params: { id: item.id } })} />
          </View>
        )}
        ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
        // Infinite scroll: fetch the next page as the user nears the end of the book.
        onEndReached={() => {
          if (!filtering) void loadNextPage();
        }}
        onEndReachedThreshold={0.6}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.maroon} colors={[colors.maroon]} />}
        ListHeaderComponent={filtering ? undefined : <DraftsStrip drafts={drafts} />}
        ListEmptyComponent={
          firstLoad ? (
            <GridSkeleton />
          ) : book.status === 'error' ? (
            <EmptyState
              title="Couldn't load your recipes"
              message={book.error ?? 'Check your connection and try again.'}
              actionLabel="Try again"
              onAction={() => void loadFirstPage()}
            />
          ) : filtering ? (
            searchingRest ? undefined : (
              <View style={{ alignItems: 'center', gap: spacing.md, paddingTop: spacing.xxl }}>
                <Text color="muted" align="center">
                  No recipes match{filter.query ? ` "${filter.query.trim()}"` : ''}.
                </Text>
                <Button title="Clear filters" variant="secondary" size="sm" onPress={() => setFilter(NO_FILTER)} />
              </View>
            )
          ) : (
            <EmptyState
              title="Your recipe book is empty"
              message="Type in a family favourite, or import one from YouTube, a blog or a photo."
              actionLabel="Add a recipe"
              onAction={() => setAdding(true)}
            />
          )
        }
        ListFooterComponent={
          book.status === 'loadingMore' || searchingRest ? (
            <View style={styles.footer}>
              <ActivityIndicator color={colors.maroon} />
              {searchingRest && (
                <Text variant="small" color="muted">
                  Searching your whole book…
                </Text>
              )}
            </View>
          ) : book.loadedAll && saved.length > 6 && !filtering ? (
            <Text variant="small" color="muted" align="center" style={styles.footer}>
              That’s your whole book.
            </Text>
          ) : undefined
        }
      />

      <FilterPanel
        key={panelOpen ? 'panel-open' : 'panel-closed'}
        visible={panelOpen}
        value={filter}
        facets={options}
        onClose={() => setPanelOpen(false)}
        onApply={(f) => {
          setFilter(f);
          setPanelOpen(false);
        }}
      />
      <TimeSheet
        key={timeOpen ? 'time-open' : 'time-closed'}
        visible={timeOpen}
        value={filter.times}
        onClose={() => setTimeOpen(false)}
        onApply={(times) => {
          patch({ times });
          setTimeOpen(false);
        }}
      />

      <Sheet visible={adding} onClose={() => setAdding(false)} title="Add a recipe">
        <View style={{ gap: spacing.sm }}>
          {ADD_OPTIONS.map(({ key, title, hint, art }) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.cream2 }]}
              onPress={() => {
                setAdding(false);
                addOption.open(key);
              }}>
              <View>
                <Image source={art} style={styles.optionIcon} contentFit="contain" />
                {isImportMode(key) && addOption.unfinished[key] && (
                  <UnfinishedDot style={{ position: 'absolute', top: -2, right: -2 }} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{title}</Text>
                <Text variant="small" color="muted">
                  {hint}
                </Text>
              </View>
            </Pressable>
          ))}
          <Button
            title="I have a share code"
            variant="ghost"
            fullWidth
            onPress={() => {
              setAdding(false);
              setEnteringCode(true);
            }}
          />
        </View>
      </Sheet>
      <CodeSheet visible={enteringCode} onClose={() => setEnteringCode(false)} />
      {addOption.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.maroon,
    alignItems: 'center',
    justifyContent: 'center',
  },
  top: { paddingHorizontal: spacing.lg, gap: spacing.sm, paddingBottom: spacing.md },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 46,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, ...type.small, fontSize: 14, color: colors.ink, paddingVertical: spacing.sm },
  chips: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  filterBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.maroon,
  },
  divider: { width: 1, height: 24, backgroundColor: colors.line },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  chipOn: { backgroundColor: colors.orangeSoft, borderColor: colors.orange },
  chipOff: { backgroundColor: colors.white, borderColor: colors.line },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, flexGrow: 1 },
  skelCard: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  draft: {
    width: 120,
    padding: spacing.sm,
    gap: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  footer: { paddingVertical: spacing.lg, alignItems: 'center', gap: spacing.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  optionIcon: { width: 44, height: 44 },
});
