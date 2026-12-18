import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import type { Timeline } from '@/lib/agent';
import { formatMinutes } from '@/lib/recipes';
import { colors, dishColors, radii, spacing } from '@/theme/tokens';

import { cardBox } from './cardStyle';

const LANE = 34;
const LABEL = 70;
const clock = (start: number, min: number) =>
  new Date(start + min * 60_000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const colorOf = (dish: number) => dishColors[dish] ?? colors.muted;

/** A gap between time labels that leaves two to four of them across the card. */
function tickStep(total: number) {
  return [10, 15, 20, 30, 60, 120, 240, 480].find((s) => total / s <= 4) ?? 720;
}

/**
 * COOKING_TIMELINE: the whole plan at a glance, one row per burner or vessel and one for the cook's own hands. Solid
 * bars need the cook, light ones look after themselves. Tap a bar to read it; "All steps" lists them in order.
 */
export function TimelineCard({ timeline: t }: { timeline: Timeline }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const start = Date.parse(t.startAt);
  const at = (min: number) => `${(min / t.totalMin) * 100}%` as const;
  const step = tickStep(t.totalMin);
  const ticks = Array.from({ length: Math.ceil(t.totalMin / step) }, (_, i) => i * step);
  const item = picked == null ? null : t.items[picked];

  return (
    <View style={[cardBox, styles.card]}>
      <View>
        <Text variant="heading" color="maroonInk">
          Ready at {clock(start, t.totalMin)}
        </Text>
        <Text variant="small" color="muted">
          {formatMinutes(t.totalMin)} · start at {clock(start, 0)}
        </Text>
        {t.lateMin > 0 && (
          <Text variant="small" color="warn">
            {formatMinutes(t.lateMin)} later than you asked for
          </Text>
        )}
      </View>

      <View style={styles.legend}>
        {t.dishes.map((d, i) => (
          <View key={i} style={styles.key}>
            <View style={[styles.dot, { backgroundColor: colorOf(i) }]} />
            <Text variant="small">{d}</Text>
          </View>
        ))}
      </View>

      <View>
        <View style={styles.axis}>
          {ticks.map((m) => (
            <Text key={m} variant="caption" color="muted" style={[styles.tick, { left: at(m) }]}>
              {clock(start, m).replace(/\s?[ap]m/, '')}
            </Text>
          ))}
        </View>
        {t.lanes.map((name, lane) => (
          <View key={name} style={styles.lane}>
            <Text variant="caption" color="muted" style={styles.label} numberOfLines={2}>
              {name}
            </Text>
            <View style={styles.track}>
              {ticks.map((m) => (
                <View key={m} style={[styles.grid, { left: at(m) }]} />
              ))}
              {t.items.map((s, i) =>
                s.lane !== lane ? null : (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.dishes[s.dish]}: ${s.task}, ${clock(start, s.start)} to ${clock(start, s.end)}`}
                    accessibilityState={{ selected: picked === i }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    onPress={() => setPicked(picked === i ? null : i)}
                    style={[styles.slot, { left: at(s.start), width: at(s.end - s.start) }]}>
                    <View
                      style={[
                        styles.bar,
                        { borderColor: colorOf(s.dish), backgroundColor: s.handsOn ? colorOf(s.dish) : `${colorOf(s.dish)}30` },
                        picked === i && styles.picked,
                      ]}
                    />
                  </Pressable>
                ),
              )}
            </View>
          </View>
        ))}
      </View>

      {item ? (
        <View style={styles.detail} accessibilityLiveRegion="polite">
          <StepLine t={t} index={picked!} start={start} />
        </View>
      ) : (
        <Text variant="caption" color="muted" style={{ fontWeight: '400' }}>
          Solid bars need you. Light ones cook on their own. Tap one to see what it is.
        </Text>
      )}

      {open && (
        <View style={styles.list}>
          {t.items.map((_, i) => (
            <StepLine key={i} t={t} index={i} start={start} />
          ))}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.toggle, pressed && { backgroundColor: colors.cream2 }]}>
        <Text variant="bodyStrong" color="maroon">
          {open ? 'Hide steps' : `All ${t.items.length} steps`}
        </Text>
        {open ? <ChevronUp size={18} color={colors.maroon} /> : <ChevronDown size={18} color={colors.maroon} />}
      </Pressable>
    </View>
  );
}

/** "6:08 pm  Rajma: Pressure cook / Burner 1 · Pressure cooker · 35 min". */
function StepLine({ t, index, start }: { t: Timeline; index: number; start: number }) {
  const s = t.items[index];
  const where = [t.lanes[s.lane] === 'Resting' ? null : t.lanes[s.lane], s.tool, formatMinutes(s.end - s.start)];
  return (
    <View style={styles.step}>
      <Text variant="small" color="muted" style={styles.time}>
        {clock(start, s.start)}
      </Text>
      <View style={[styles.dot, { marginTop: 5, backgroundColor: colorOf(s.dish) }]} />
      <View style={{ flex: 1 }}>
        <Text variant="small">
          <Text variant="small" style={{ fontWeight: '600' }}>
            {t.dishes[s.dish]}:
          </Text>{' '}
          {s.task}
        </Text>
        <Text variant="caption" color="muted" style={{ fontWeight: '400' }}>
          {where.filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '96%', padding: spacing.md, paddingBottom: 0, gap: spacing.md, overflow: 'hidden' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xs },
  key: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  axis: { height: 16, marginLeft: LABEL },
  tick: { position: 'absolute', fontWeight: '400' },
  lane: { flexDirection: 'row', alignItems: 'center', height: LANE, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  label: { width: LABEL, paddingRight: spacing.xs },
  track: { flex: 1, height: LANE },
  grid: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  slot: { position: 'absolute', top: 0, height: LANE, paddingVertical: 6, paddingRight: 2 }, // 2 px between neighbours
  bar: { flex: 1, borderRadius: 4, borderWidth: 1 },
  picked: { borderWidth: 2, borderColor: colors.ink },
  detail: { padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.cream2 },
  list: { gap: spacing.sm },
  step: { flexDirection: 'row', gap: spacing.sm },
  time: { width: 62 },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 46,
    marginHorizontal: -spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
});
