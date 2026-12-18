import { router } from 'expo-router';
import { ArrowUpRight, Clock, Heart, Leaf, Plus, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Mast } from '@/components/Page';
import { DishRow } from '@/components/recipes/Dish';
import { FilterPanel, TimeSheet } from '@/components/recipes/FilterPanel';
import { MethodTiles, SaveRecipeSheet, UnfinishedDot, useMethods } from '@/components/recipes/Methods';
import { CodeSheet } from '@/components/recipes/CodeSheet';
import { Screen, TabTitle } from '@/components/Screen';
import { useTabBarInset } from '@/components/TabBar';
import { Art, Button, Chip, Link, Recovery, RoundButton, Skeleton, Text, textStyle, toast } from '@/components/ui';
import { useToday } from '@/lib/goals';
import {
  dishFacts,
  facets,
  isFiltering,
  loadAllPages,
  loadFirstPage,
  loadNextPage,
  matches,
  needsWholeBook,
  NO_FILTER,
  panelCount,
  recentlyOpened,
  sortRecipes,
  toggleFavourite,
  useRecipeBook,
  type BookFilter,
  type Recipe,
} from '@/lib/recipes';
import { syncSampleRecipes } from '@/lib/sample-recipes';
import { regionOf } from '@/lib/seasonal';
import { useSession } from '@/providers/SessionProvider';
import { colors, ICON_STROKE, radii, spacing, type } from '@/theme/tokens';

const openRecipe = (r: Recipe) => router.push({ pathname: '/recipe/[id]', params: { id: r.id } });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A recipe of the book: opens it, and its heart marks a favourite. */
function BookRow({ recipe }: { recipe: Recipe }) {
  const on = !!recipe.isFavorite;
  return (
    <DishRow
      title={recipe.title}
      meta={dishFacts(recipe)}
      imageKey={recipe.imageKey}
      onPress={() => openRecipe(recipe)}
      right={
        <RoundButton
          icon={Heart}
          tone="plain"
          fill={on ? colors.maroon : undefined}
          selected={on}
          label={on ? `Remove ${recipe.title} from favourites` : `Add ${recipe.title} to favourites`}
          onPress={() =>
            toggleFavourite(recipe).catch((e) => toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) }))
          }
        />
      }
    />
  );
}

/** Drafts from imports (F3) wait here for review before they join the book. */
function Drafts({ drafts }: { drafts: Recipe[] }) {
  if (!drafts.length) return null;
  const card = (d: Recipe) => (
    <Pressable
      key={d.id}
      accessibilityRole="button"
      accessibilityLabel={`Finish your draft: ${d.title}`}
      onPress={() => router.push({ pathname: '/recipe/edit', params: { id: d.id, from: 'book' } })}
      style={({ pressed }) => [styles.draft, drafts.length > 1 && { width: 300 }, pressed && { opacity: 0.8 }]}>
      <Art name="book" size={62} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="dish" color="burgundy">
          Finish your draft
        </Text>
        <Text variant="small" color="muted" numberOfLines={1}>
          {d.title}
        </Text>
      </View>
      <ArrowUpRight size={20} strokeWidth={ICON_STROKE} color={colors.maroon} />
    </Pressable>
  );
  if (drafts.length === 1) return card(drafts[0]);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -spacing.gutter }}
      contentContainerStyle={{ gap: 10, paddingHorizontal: spacing.gutter }}>
      {drafts.map(card)}
    </ScrollView>
  );
}

const Loading = () => (
  <View accessibilityLabel="Loading your recipes">
    {['62%', '48%', '55%', '40%', '58%'].map((w) => (
      <View key={w} style={styles.skeleton}>
        <Skeleton width={68} height={68} radius={34} />
        <View style={{ flex: 1, gap: 10 }}>
          <Skeleton width={w as '62%'} height={17} />
          <Skeleton width="34%" height={12} />
        </View>
      </View>
    ))}
  </View>
);

/** The cookbook: every saved recipe as a list, with search and filters that run on the phone. */
export default function RecipesScreen() {
  const book = useRecipeBook();
  const tabInset = useTabBarInset();
  const [filter, setFilter] = useState<BookFilter>(NO_FILTER);
  const today = useToday();
  const region = regionOf(useSession().profile?.homeCuisine);
  const [adding, setAdding] = useState(false);
  const [enteringCode, setEnteringCode] = useState(false);
  const methods = useMethods(); // the red dots, and pick-up-or-start-over for an unfinished import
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
  const times = filter.times.length;

  const refresh = async () => {
    setRefreshing(true);
    await loadFirstPage();
    setRefreshing(false);
  };

  const firstLoad = (book.status === 'loading' || book.status === 'idle') && !book.items.length;
  const failed = book.status === 'error' && !book.items.length;
  const searchingRest = wholeBook && !book.loadedAll && book.status !== 'error';
  const empty = !firstLoad && !failed && !book.items.length;
  const noMatches = filtering && !searchingRest && !shown.length && !firstLoad && !failed && !empty;
  const recent = noMatches ? recentlyOpened() : [];

  const overlays = (
    <>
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
        onApply={(t) => {
          patch({ times: t });
          setTimeOpen(false);
        }}
      />
      <SaveRecipeSheet visible={adding} onClose={() => setAdding(false)} onPick={methods.open} unfinished={methods.unfinished} />
      <CodeSheet visible={enteringCode} onClose={() => setEnteringCode(false)} />
      {methods.sheet}
    </>
  );

  const start = (
    <View style={{ gap: 18 }}>
      <View style={{ gap: 4 }}>
        <Text variant="title" style={{ fontSize: 29 }}>
          Start with a favourite
        </Text>
        <Text color="muted">Have a photo, a link or a story from home?</Text>
      </View>
      <MethodTiles onPick={methods.open} unfinished={methods.unfinished} />
      <Link title="Enter a share code" onPress={() => setEnteringCode(true)} />
    </View>
  );

  if (empty)
    return (
      <Screen scroll={false}>
        <ScrollView
          contentContainerStyle={{ paddingBottom: tabInset + 18 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[colors.maroon]} tintColor={colors.maroon} />}>
          <Mast eyebrow="Your collection" title="My cookbook" art="book" />
          <View style={{ padding: spacing.gutter }}>{start}</View>
        </ScrollView>
        {overlays}
      </Screen>
    );

  return (
    <Screen scroll={false}>
      {/* Search and filters stay put while the list scrolls. */}
      <View style={styles.top}>
        <TabTitle
          eyebrow={
            book.loadedAll && !failed
              ? [plural(saved.length, 'recipe'), drafts.length && plural(drafts.length, 'draft')].filter(Boolean).join(' / ')
              : undefined
          }
          title="My cookbook"
          right={
            <RoundButton icon={Plus} tone="maroon" label="Save a recipe" onPress={() => setAdding(true)}>
              {Object.keys(methods.unfinished).length > 0 && <UnfinishedDot style={{ position: 'absolute', top: 0, right: 0 }} />}
            </RoundButton>
          }
        />
        {!failed && (
          <>
            <View style={styles.search}>
              <Search size={19} strokeWidth={ICON_STROKE} color={colors.muted} />
              <TextInput
                value={filter.query}
                onChangeText={(query) => patch({ query })}
                placeholder="Search dishes or ingredients"
                placeholderTextColor={colors.muted}
                selectionColor={colors.maroon}
                returnKeyType="search"
                accessibilityLabel="Search recipes"
                style={styles.searchInput}
              />
              {!!filter.query && (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={12} onPress={() => patch({ query: '' })}>
                  <X size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
                </Pressable>
              )}
              </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.chipsRow}
              contentContainerStyle={styles.chips}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={inPanel ? `Filters and sort, ${inPanel} set` : 'Filters and sort'}
                hitSlop={{ top: 7, bottom: 7, left: 6 }}
                onPress={() => setPanelOpen(true)}
                style={({ pressed }) => [styles.filter, inPanel > 0 && styles.filterOn, pressed && { opacity: 0.8 }]}>
                <SlidersHorizontal size={15} strokeWidth={ICON_STROKE} color={inPanel ? colors.white : colors.ink} />
                {inPanel > 0 && (
                  <Text variant="caption" color="white" style={{ fontWeight: '700' }}>
                    {inPanel}
                  </Text>
                )}
              </Pressable>
              <Chip small grow icon={Heart} label="Favourites" selected={filter.favourites} onPress={() => patch({ favourites: !filter.favourites })} />
              <Chip small grow icon={Leaf} label="In season" selected={filter.inSeason} onPress={() => patch({ inSeason: !filter.inSeason })} />
              {/* Like the others, a second tap takes it off. */}
              <Chip small grow icon={Clock} label="Time" accessibilityLabel={times ? `Time, ${times} set` : 'Time'} selected={times > 0} onPress={() => (times ? patch({ times: [] }) : setTimeOpen(true))} />
            </ScrollView>
          </>
        )}
      </View>

      {failed ? (
        <View style={{ paddingHorizontal: spacing.gutter, paddingTop: 8 }}>
          <Recovery
            art="book"
            title="Book unavailable"
            message={book.error ?? 'Check your connection and try again.'}
            onRetry={() => void loadFirstPage()}
          />
        </View>
      ) : (
        <FlatList
          data={firstLoad ? [] : shown}
          keyExtractor={(r) => r.id}
          contentContainerStyle={[styles.list, { paddingBottom: tabInset + 24 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => <BookRow recipe={item} />}
          // Infinite scroll: fetch the next page as the user nears the end of the book.
          onEndReached={() => {
            if (!filtering) void loadNextPage();
          }}
          onEndReachedThreshold={0.6}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.maroon} colors={[colors.maroon]} />}
          ListHeaderComponent={filtering ? undefined : <Drafts drafts={drafts} />}
          ListEmptyComponent={
            firstLoad ? (
              <Loading />
            ) : noMatches ? (
              <View style={{ gap: 18 }}>
                <View style={{ gap: 4 }}>
                  <Text variant="title" style={{ fontSize: 29 }}>
                    No matches{filter.query.trim() ? ` for “${filter.query.trim()}”` : ''}
                  </Text>
                  <Text color="muted">
                    {filter.query.trim() ? 'Try another name or clear the filters.' : 'Try fewer filters.'}
                  </Text>
                </View>
                <Button title="Clear search & filters" variant="secondary" fullWidth onPress={() => setFilter(NO_FILTER)} />
                {recent.length > 0 && (
                  <View>
                    <Text variant="heading">Recently opened</Text>
                    {recent.map((r) => (
                      <BookRow key={r.id} recipe={r} />
                    ))}
                  </View>
                )}
              </View>
            ) : filtering || searchingRest ? undefined : (
              <View style={{ paddingTop: 22 }}>{start}</View>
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
            ) : undefined
          }
        />
      )}
      {overlays}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: spacing.gutter, paddingTop: 24, gap: 14, paddingBottom: 14 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 15,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  searchInput: textStyle(type.body, { lineHeight: undefined, flex: 1, minWidth: 0, color: colors.ink, paddingVertical: 10 }, { outlineStyle: 'none' }),
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 38,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  filterOn: { backgroundColor: colors.burgundy, borderColor: colors.burgundy },
  // As long as the search bar above it; it scrolls inside that length if the labels don't fit.
  chipsRow: { flexGrow: 0 },
  chips: { gap: 6, flexGrow: 1 },
  list: { paddingHorizontal: spacing.gutter, flexGrow: 1 },
  skeleton: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.line },
  draft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 80,
    paddingVertical: 9,
    paddingLeft: 14,
    paddingRight: 18,
    marginBottom: 8,
    borderRadius: 20,
    backgroundColor: colors.cream,
  },
  footer: { paddingVertical: 18, alignItems: 'center', gap: 8 },
});
