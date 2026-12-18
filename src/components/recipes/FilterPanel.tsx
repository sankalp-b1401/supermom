import { Check, Clock } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FOOTER_SHADOW, Pair, TopBar } from '@/components/Page';
import { Button, Link, Sheet, Text } from '@/components/ui';
import { CALORIE_RANGES, DIET_LABEL, NO_FILTER, SORTS, TIME_RANGES, type BookFilter, type SortKey } from '@/lib/recipes';
import { colors, ICON_STROKE, radii, spacing } from '@/theme/tokens';

type ListKey = 'times' | 'calories' | 'courses' | 'cuisines' | 'diets' | 'tags';
type Option = { value: string; label: string };
type Section =
  | { key: 'sort'; label: string; options: Option[] }
  | { key: ListKey; label: string; options: Option[]; help?: { title: string; text: string } };

const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** "Time available": the time ranges as tiles. Remount it on each open (key), so the draft starts from the current choice. */
export function TimeSheet({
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
  const [draft, setDraft] = useState(value);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Time available"
      footer={
        <Pair>
          <Button title="Clear" variant="secondary" grow disabled={!draft.length} onPress={() => setDraft([])} />
          <Button title="Apply" grow onPress={() => onApply(draft)} />
        </Pair>
      }>
      <View style={styles.tiles}>
        {TIME_RANGES.map((r) => {
          const on = draft.includes(r.id);
          return (
            <Pressable
              key={r.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => setDraft((d) => flip(d, r.id))}
              style={[styles.tile, on && styles.tileOn]}>
              <Clock size={24} strokeWidth={ICON_STROKE} color={on ? colors.white : colors.maroon} />
              <Text color={on ? 'white' : 'ink'} align="center">
                {r.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

/** A radio or checkbox row. */
function OptionRow({
  kind,
  label,
  note,
  on,
  onPress,
}: {
  kind: 'radio' | 'check';
  label: string;
  note?: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={kind === 'radio' ? 'radio' : 'checkbox'}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      {kind === 'radio' ? (
        <View style={[styles.radio, on && { borderColor: colors.maroon }]}>{on && <View style={styles.radioDot} />}</View>
      ) : (
        <View style={[styles.check, on && styles.checkOn]}>{on && <Check size={14} strokeWidth={3} color={colors.white} />}</View>
      )}
      <View style={styles.rowText}>
        <Text variant={on ? 'bodyStrong' : 'body'} style={{ flex: 1 }}>{label}</Text>
        {note && (
          <Text variant="small" color="muted">
            {note}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/**
 * Full-screen Filters & Sort: sections on the left, that section's choices on the right, See results at the bottom.
 * Choices are a draft until See results; closing with X discards them. The parent remounts it on each open (key), so
 * the draft starts from the current filters.
 */
export function FilterPanel({
  visible,
  value,
  facets,
  onApply,
  onClose,
}: {
  visible: boolean;
  value: BookFilter;
  facets: { courses: string[]; cuisines: string[]; diets: string[]; tags: string[] };
  onApply: (f: BookFilter) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const insets = useSafeAreaInsets();
  const [active, setActive] = useState<Section['key']>('sort');

  const sections: Section[] = [
    { key: 'sort', label: 'Sort by', options: SORTS.map((s) => ({ value: s.key, label: s.label })) },
    {
      key: 'times',
      label: 'Cooking time',
      options: TIME_RANGES.map((r) => ({ value: r.id, label: r.label })),
      help: { title: 'What is cooking time?', text: 'Prep and cooking time together, from start to plate.' },
    },
    { key: 'courses', label: 'Course', options: facets.courses.map((c) => ({ value: c, label: c })) },
    { key: 'cuisines', label: 'Cuisine', options: facets.cuisines.map((c) => ({ value: c, label: c })) },
    {
      key: 'calories',
      label: 'Calories',
      options: CALORIE_RANGES.map((r) => ({ value: r.id, label: r.label })),
      help: { title: 'What are calories here?', text: 'The energy in one serving of the recipe.' },
    },
    { key: 'diets', label: 'Diet', options: facets.diets.map((d) => ({ value: d, label: DIET_LABEL[d] ?? d })) },
    { key: 'tags', label: 'Tags', options: facets.tags.map((t) => ({ value: t, label: t })) },
  ];
  // Only sections with something to choose (time, calories and sort always have choices).
  const shown = sections.filter((s) => s.options.length);
  const current = shown.find((s) => s.key === active) ?? shown[0];

  const count = (s: Section) => (s.key === 'sort' ? 0 : draft[s.key].length);
  const toggle = (key: ListKey, v: string) =>
    setDraft((d) => ({ ...d, [key]: d[key].includes(v) ? d[key].filter((x) => x !== v) : [...d[key], v] }));

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <TopBar
          line
          close
          label="Filters & sort"
          onBack={onClose}
          right={<Link title="Clear all" onPress={() => setDraft((d) => ({ ...NO_FILTER, query: d.query, favourites: d.favourites, inSeason: d.inSeason }))} />}
        />
        <View style={styles.body}>
          <ScrollView style={styles.rail} contentContainerStyle={{ flexGrow: 1 }}>
            {shown.map((s) => {
              const on = s.key === current.key;
              const n = count(s);
              return (
                <Pressable
                  key={s.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  onPress={() => setActive(s.key)}
                  style={[styles.railItem, on && styles.railItemOn]}>
                  {on && <View style={styles.railBar} />}
                  <Text variant="dish" style={{ flex: 1, fontSize: 17 }} color={on ? 'maroon' : 'ink'}>
                    {s.label}
                  </Text>
                  {n > 0 && (
                    <View style={styles.countDot}>
                      <Text variant="caption" color="white">
                        {n}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.pane}>
            <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
              {current.key === 'sort'
                ? current.options.map((o) => (
                    <OptionRow
                      key={o.value}
                      kind="radio"
                      label={o.label}
                      note={o.value === 'recent' ? '(default)' : undefined}
                      on={draft.sort === o.value}
                      onPress={() => setDraft((d) => ({ ...d, sort: o.value as SortKey }))}
                    />
                  ))
                : current.options.map((o) => (
                    <OptionRow
                      key={o.value}
                      kind="check"
                      label={o.label}
                      on={draft[current.key as ListKey].includes(o.value)}
                      onPress={() => toggle(current.key as ListKey, o.value)}
                    />
                  ))}
              <View style={{ flex: 1 }} />
              {current.key !== 'sort' && current.help && (
                <View style={styles.help}>
                  <Text variant="dish">{current.help.title}</Text>
                  <Text variant="small" color="muted">
                    {current.help.text}
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        </View>

        <View style={[styles.footer, { paddingBottom: 20 + insets.bottom }]}>
          <Button title="See results" fullWidth onPress={() => onApply(draft)} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  body: { flex: 1, flexDirection: 'row' },
  rail: { flexGrow: 0, width: '40%', borderRightWidth: 1, borderRightColor: colors.line, backgroundColor: colors.cream2 },
  railItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 60,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  railItemOn: { backgroundColor: colors.background },
  railBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: colors.maroon },
  countDot: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.maroon,
  },
  pane: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg },
  rowText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingRight: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: colors.maroon },
  check: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.maroon, borderColor: colors.maroon },
  help: { gap: spacing.xs, padding: spacing.lg },
  footer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: 18,
    ...FOOTER_SHADOW,
  },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 94,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
  tileOn: { backgroundColor: colors.burgundy, borderColor: colors.burgundy },
});
