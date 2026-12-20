import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Dish } from '@/components/recipes/Dish';
import { DeepPanel, Disclosure, Text } from '@/components/ui';
import type { Timeline } from '@/lib/agent';
import { cachedRecipes, formatMinutes } from '@/lib/recipes';
import { colors, dishColors } from '@/theme/tokens';

type Item = Timeline['items'][number];

const LABEL = 70;
const BAR = 26;
const clock = (start: number, min: number) =>
  new Date(start + min * 60_000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const colorOf = (dish: number) => dishColors[dish] ?? colors.muted;
// Diagonal lines for a step that looks after itself, wide enough for any screen; the bar clips them.
const HATCH = Array.from({ length: 160 }, (_, i) => `M${i * 7} 0l-${BAR} ${BAR}`).join('');

/** A gap between time labels that leaves two to four of them across the card. */
function tickStep(total: number) {
  return [10, 15, 20, 30, 60, 120, 240, 480].find((s) => total / s <= 4) ?? 720;
}

/**
 * COOKING_TIMELINE: when to start, then the whole plan at a glance, one row per burner or vessel and one for the cook's
 * own hands. When others help, first one row per person with everything they do. Solid bars need someone, striped ones look after themselves. Tap a bar to read it; the steps are also
 * there as a list.
 */
export function TimelineCard({ timeline: t }: { timeline: Timeline }) {
  const [picked, setPicked] = useState<number | null>(null);
  const start = Date.parse(t.startAt);
  const at = (min: number) => `${(min / t.totalMin) * 100}%` as const;
  const step = tickStep(t.totalMin);
  const ticks = Array.from({ length: Math.ceil(t.totalMin / step) }, (_, i) => i * step);
  const people = t.people ?? [];
  const shared = people.length > 1;
  const things = t.lanes.map((name, lane) => ({ name, shows: (s: Item) => s.lane === lane }));
  const groups = shared
    ? [
        { title: 'Who does what', rows: people.map((name, who) => ({ name, shows: (s: Item) => s.who === who })) },
        { title: 'Burners & vessels', rows: things.filter((r) => !people.includes(r.name)) },
      ]
    : [{ title: 'Burner schedule', rows: things }];
  const burners = t.lanes.filter((l) => /^burner/i.test(l)).length;
  // The plate is one of these dishes from the cook's own book, when it has a photo.
  const names = t.dishes.map((d) => d.toLowerCase());
  const dish = cachedRecipes().find((r) => r.imageKey && names.some((n) => `${r.title.toLowerCase()} `.startsWith(`${n} `)));

  return (
    <View style={{ gap: 18 }}>
      <DeepPanel style={{ gap: 8, minHeight: 154 }}>
        <View style={{ paddingRight: 100, gap: 8 }}>
          <Text variant="eyebrow" color="orangeSoft">
            Start cooking at
          </Text>
          <Text variant="display" color="background" numberOfLines={1} adjustsFontSizeToFit>
            {clock(start, 0)}
          </Text>
          <Text variant="small" color="orangeSoft">
            {[formatMinutes(t.totalMin), burners && `${burners} burner${burners === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
          </Text>
          {shared && (
            <Text variant="small" color="orangeSoft">
              {`${people.slice(0, -1).join(', ')} and ${people[people.length - 1]}`}
            </Text>
          )}
          <Text variant="small" color="orangeSoft">
            Ready at {clock(start, t.totalMin)}
            {t.lateMin > 0 ? `, ${formatMinutes(t.lateMin)} later than you asked for` : ''}
          </Text>
        </View>
        <Dish title={dish?.title ?? t.dishes[0] ?? 'Dinner'} imageKey={dish?.imageKey} size={152} shadow="feature" style={styles.plate} />
      </DeepPanel>

      {groups.map(({ title, rows }, g) =>
        !rows.length ? null : (
        <View key={title} style={{ gap: 14 }}>
          <Text variant="heading">{title}</Text>
          {g === 0 && (
            <View style={styles.legend}>
              {t.dishes.map((d, i) => (
                <View key={i} style={styles.key}>
                  <View style={[styles.dot, { backgroundColor: colorOf(i) }]} />
                  <Text variant="caption">{d}</Text>
                </View>
              ))}
            </View>
          )}
          <View style={styles.axis}>
            {ticks.map((m) => (
              <Text key={m} variant="caption" style={[styles.tick, { left: at(m) }]}>
                {clock(start, m).replace(/\s?[ap]m/, '')}
              </Text>
            ))}
          </View>
          {rows.map(({ name, shows }) => (
            <View key={name} style={styles.lane}>
              <Text variant="caption" style={styles.label} numberOfLines={2}>
                {name}
              </Text>
              <View style={styles.rail}>
                {t.items.map((s, i) =>
                  !shows(s) ? null : (
                    <Pressable
                      key={i}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.dishes[s.dish]}: ${s.task}, ${clock(start, s.start)} to ${clock(start, s.end)}${s.handsOn ? (shared && s.who != null ? `, ${people[s.who]}` : '') : ', cooks on its own'}`}
                      accessibilityState={{ selected: picked === i }}
                      hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
                      onPress={() => setPicked(picked === i ? null : i)}
                      style={[styles.slot, { left: at(s.start), width: at(s.end - s.start) }]}>
                      <View style={[styles.bar, { backgroundColor: s.handsOn ? colorOf(s.dish) : colors.white }, picked === i && styles.picked]}>
                        {!s.handsOn && (
                          <Svg width={1120} height={BAR}>
                            <Path d={HATCH} stroke={colorOf(s.dish)} strokeWidth={2} />
                          </Svg>
                        )}
                      </View>
                    </Pressable>
                  ),
                )}
              </View>
            </View>
          ))}
        </View>
        ),
      )}

      {picked != null ? (
        <View accessibilityLiveRegion="polite">
          <StepLine t={t} index={picked} start={start} />
        </View>
      ) : (
        <Text variant="small" color="muted">
          {shared ? 'Solid bars need someone.' : 'Solid bars need you.'} Striped bars cook on their own.
        </Text>
      )}
      <Disclosure title={`See all ${t.items.length} steps`}>
        {t.items.map((_, i) => (
          <StepLine key={i} t={t} index={i} start={start} />
        ))}
      </Disclosure>
    </View>
  );
}

/** "6:08 pm  Rajma: Pressure cook / Burner 1 · Pressure cooker · 35 min". */
function StepLine({ t, index, start }: { t: Timeline; index: number; start: number }) {
  const s = t.items[index];
  const who = (t.people?.length ?? 0) > 1 && s.who != null ? t.people?.[s.who] : null;
  const lane = t.lanes[s.lane];
  const where = [who, lane === 'Resting' || lane === who ? null : lane, s.tool, formatMinutes(s.end - s.start)];
  return (
    <View style={styles.step}>
      <Text variant="small" color="muted" style={{ width: 62 }}>
        {clock(start, s.start)}
      </Text>
      <View style={[styles.dot, { marginTop: 6, backgroundColor: colorOf(s.dish) }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" style={{ fontSize: 14 }}>
          <Text variant="small" style={{ fontSize: 14, fontWeight: '700' }}>
            {t.dishes[s.dish]}:
          </Text>{' '}
          {s.task}
        </Text>
        <Text variant="caption" color="muted">
          {where.filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  plate: { position: 'absolute', right: -50, top: '50%', marginTop: -53, transform: [{ rotate: '-14deg' }] },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  axis: { height: 16, marginLeft: LABEL },
  tick: { position: 'absolute' },
  lane: { flexDirection: 'row', alignItems: 'center', minHeight: BAR },
  label: { width: LABEL, paddingRight: 6 },
  rail: { flex: 1, height: BAR, backgroundColor: colors.cream2 },
  slot: { position: 'absolute', top: 0, height: BAR, paddingRight: 2 }, // 2 px between neighbours
  bar: { flex: 1, borderRadius: 5, overflow: 'hidden' },
  picked: { borderWidth: 2, borderColor: colors.ink },
  step: { flexDirection: 'row', gap: 8 },
});
