import { router, useFocusEffect } from 'expo-router';
import { ArrowRight, Check, Plus, Target, Utensils, type LucideIcon } from 'lucide-react-native';
import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, FadeIn, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useTabBarInset } from '@/components/TabBar';
import { Art, Dashes, Gingham, Link, Skeleton, Text, toast } from '@/components/ui';
import { checkIn, loadGoals, undoCheckIn, useGoals, useNow } from '@/lib/goals';
import { homeGoals, type GoalLine } from '@/lib/home-goals';
import { loadReminders, useReminders } from '@/lib/reminders';
import { colors, ICON_STROKE, spacing } from '@/theme/tokens';

import { goalIcon } from './look';

const FULL = 350; // the card's width on a 390-wide phone, which the sizes below are for
const BOOK = 142;
const TICKED_MS = 1100; // how long a goal just finished stays before the next takes its place

const open = () => router.navigate('/goals');
const create = () => router.push('/goal/edit');
const failed = (e: unknown) => toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });

/**
 * Home's goals: how many of today's are met and the next one or two to tick off, however many there are. What it says
 * is worked out in lib/home-goals; the goals and check-ins are the Goals page's own.
 */
export function HomeGoalsSection() {
  const { items, status } = useGoals();
  const reminders = useReminders();
  const now = useNow();
  const tabBar = useTabBarInset();
  const [pinned, setPinned] = useState<string[]>([]);
  const [finishing, setFinishing] = useState<string | null>(null);
  const saving = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadReminders();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  // Coming back to Home puts them in order again.
  useFocusEffect(useCallback(() => () => setPinned([]), []));

  const waiting = reminders.status === 'idle' || reminders.status === 'loading';
  const ready = status === 'ready' && (!waiting || !items.length);
  const home = homeGoals(items, reminders.items, now, { pinned, finishing });

  const count = async ({ item: { goal, progress }, action }: GoalLine, shown: GoalLine[]) => {
    if (action.type === 'meal') return router.navigate('/log');
    if (saving.current.has(goal.id)) return; // a second tap on the same one
    saving.current.add(goal.id);
    setPinned(shown.map((l) => l.item.goal.id));
    const finished = progress.current + action.amount >= goal.target;
    if (finished) {
      setFinishing(goal.id);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setFinishing(null), TICKED_MS);
    }
    try {
      await checkIn(goal.id, action.amount);
      toast({
        message: finished ? `${goal.title}: goal reached! 💗` : `${goal.title}: ${action.label.replace(/^Log /, '')} added`,
        kind: 'success',
        durationMs: 5000,
        above: tabBar, // over the chat bar, not over the next goal
        action: {
          label: 'Undo',
          onPress: () => {
            setFinishing(null);
            void undoCheckIn(goal.id).catch(failed);
          },
        },
      });
    } catch (e) {
      setFinishing(null);
      failed(e);
    } finally {
      saving.current.delete(goal.id);
    }
  };

  let card: ReactNode;
  if (status === 'error' && !items.length)
    card = (
      <Cloth tall>
        <Title size={26}>{'Couldn’t load\nyour goals'}</Title>
        <Pill icon={ArrowRight} label="Try again" filled onPress={() => void loadGoals()} />
      </Cloth>
    );
  else if (!ready && status !== 'error') card = <Skeleton height={166} radius={24} />;
  else if (home.kind === 'none')
    card = (
      <Cloth tall>
        <Title size={26}>{'One habit\nat a time'}</Title>
        <Pill icon={Plus} label="Set a goal" filled big onPress={create} />
      </Cloth>
    );
  else if (home.kind === 'done')
    card = (
      <Cloth tall>
        <Title size={26}>All done today!</Title>
        <Note>{home.note}</Note>
        <Bar progress={1} color={colors.ok} />
      </Cloth>
    );
  else {
    const rows = home.kind === 'today' ? home.next : [];
    card = (
      <Cloth
        inset={
          home.kind === 'longer' ? (
            <Line
              icon={Target}
              title={home.entry.title}
              note={home.entry.note}
              onPress={open}
              right={<Pill icon={ArrowRight} label="Open" filled spoken="Open your goals" onPress={open} />}
            />
          ) : rows.length ? (
            rows.map((line, i) => {
              const { goal } = line.item;
              const ticked = goal.id === finishing;
              return (
                <Animated.View key={goal.id} entering={FadeIn.duration(260)} layout={LinearTransition.duration(300)}>
                  {i > 0 && <Dashes color={colors.dash} />}
                  <Line
                    icon={goalIcon(goal.templateId)}
                    title={goal.title}
                    note={ticked ? 'Goal met' : line.note}
                    onPress={() => router.push({ pathname: '/goal/[id]', params: { id: goal.id } })}
                    right={
                      <Pill
                        icon={ticked || line.action.type === 'done' ? Check : line.action.type === 'meal' ? Utensils : Plus}
                        label={ticked ? 'Done' : line.action.label}
                        spoken={line.action.type === 'meal' ? `Log a meal for ${goal.title}` : line.action.type === 'done' ? `${goal.title}, done` : `${goal.title}, add ${line.action.label}`}
                        filled={i === 0}
                        ticked={ticked}
                        onPress={() => void count(line, rows)}
                      />
                    }
                  />
                </Animated.View>
              );
            })
          ) : null
        }>
        <Title size={home.progress == null || home.title.length > 11 ? 26 : home.title.length > 8 ? 33 : 41}>{home.title}</Title>
        <Note>{home.note}</Note>
        {home.progress != null && (
          <Bar progress={home.progress} color={home.kind === 'today' && home.over ? colors.warn : home.progress >= 1 ? colors.ok : colors.maroon} />
        )}
      </Cloth>
    );
  }

  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text variant="heading" accessibilityRole="header">
          Your goals
        </Text>
        {items.length > 0 && <Link title="View all" label="View all goals" iconAfter={ArrowRight} onPress={open} />}
      </View>
      {card}
    </View>
  );
}

/** How much smaller than on a 390-wide phone the card is. It never grows past its drawn size. */
const useScale = () => Math.min(1, (useWindowDimensions().width - 2 * spacing.gutter) / FULL);

/** The gingham card: words on the left, the recipe book on the right, and the white part under them. */
function Cloth({ tall, inset, children }: { tall?: boolean; inset?: ReactNode; children: ReactNode }) {
  const k = useScale();
  return (
    <Animated.View layout={LinearTransition.duration(300)} style={styles.card}>
      <Gingham />
      <View style={[styles.summary, (tall || !inset) && styles.tall, { paddingRight: (BOOK + 3) * k }]}>
        <View style={[styles.book, { right: 13 * k }]} pointerEvents="none">
          <Art name="book" size={BOOK * k} />
        </View>
        {children}
      </View>
      {!!inset && <View style={styles.inset}>{inset}</View>}
    </Animated.View>
  );
}

function Title({ size, children }: { size: number; children: string }) {
  const k = useScale();
  return (
    <Text
      variant="display"
      accessibilityLiveRegion="polite"
      numberOfLines={children.split('\n').length}
      adjustsFontSizeToFit
      style={{ fontSize: size * k, lineHeight: Math.ceil(size * 1.17 * k), letterSpacing: size * -0.039 }}>
      {children}
    </Text>
  );
}

const Note = ({ children }: { children: string }) => (
  <Text variant="label" color="burgundy" numberOfLines={2} style={{ fontWeight: '500' }}>
    {children}
  </Text>
);

function Bar({ progress, color }: { progress: number; color: string }) {
  const p = Math.max(0, Math.min(1, progress || 0));
  const at = useSharedValue(p);
  useEffect(() => {
    at.value = withTiming(p, { duration: 350, easing: Easing.out(Easing.cubic) });
  }, [p, at]);
  const fill = useAnimatedStyle(() => ({ width: `${at.value * 100}%` }));
  return (
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }} style={styles.track}>
      <Animated.View style={[styles.fill, { backgroundColor: color }, fill]} />
    </View>
  );
}

function Line({ icon, title, note, right, onPress }: { icon: LucideIcon; title: string; note: string; right: ReactNode; onPress: () => void }) {
  return (
    <View style={styles.line}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${note}`} onPress={onPress} style={({ pressed }) => [styles.lineMain, pressed && { opacity: 0.65 }]}>
        <View style={styles.medal}>{createElement(icon, { size: 20, strokeWidth: ICON_STROKE, color: colors.maroon })}</View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={2} style={{ lineHeight: 19 }}>
            {title}
          </Text>
          <Text variant="small" color="muted" style={{ fontSize: 12.5 }}>
            {note}
          </Text>
        </View>
      </Pressable>
      {right}
    </View>
  );
}

function Pill({
  icon: Icon,
  label,
  spoken,
  filled,
  big,
  ticked,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  spoken?: string;
  filled?: boolean;
  big?: boolean;
  /** Just finished: says so, and can't be tapped. */
  ticked?: boolean;
  onPress: () => void;
}) {
  const ink = filled || ticked ? 'white' : 'maroon';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken ?? label}
      disabled={ticked}
      hitSlop={big ? 2 : 5}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        big && styles.pillBig,
        { backgroundColor: ticked ? colors.ok : filled ? colors.maroon : colors.blush },
        pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
      ]}>
      <Icon size={big ? 17 : 15} strokeWidth={2} color={colors[ink]} />
      <Text variant="small" color={ink} numberOfLines={1} style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
  card: { borderRadius: 24, overflow: 'hidden', backgroundColor: colors.cream2 },
  summary: { minHeight: 123, justifyContent: 'center', paddingLeft: 22, paddingVertical: 17 },
  tall: { minHeight: 166 },
  book: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  inset: {
    marginHorizontal: 10,
    marginBottom: 10,
    paddingHorizontal: 13,
    borderRadius: 17,
    backgroundColor: colors.paper,
    ...({ boxShadow: '0 2px 8px rgba(96, 19, 41, 0.04)' } as object),
  },
  track: { width: '100%', maxWidth: 143, height: 6, marginTop: 10, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.track },
  fill: { height: 6, borderRadius: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 68, paddingVertical: 10 },
  lineMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  medal: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.peach, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 35, paddingHorizontal: 12, borderRadius: 18 },
  pillBig: { alignSelf: 'flex-start', height: 42, marginTop: 12, paddingHorizontal: 15, gap: 8, borderRadius: 21 },
});
