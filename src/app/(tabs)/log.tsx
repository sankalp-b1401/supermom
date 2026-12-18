import { BookOpen, Calendar, ChevronRight, Coffee, Loader, Moon, Plus, Sun, Sunrise, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { ComposerAction, ComposerBar } from '@/components/AskBox';
import { EnergyPanel } from '@/components/meals/DayTotals';
import { monthLabel, MonthSheet, WeekStrip } from '@/components/meals/Days';
import { MealSheet } from '@/components/meals/MealSheet';
import { RecipePicker } from '@/components/meals/RecipePicker';
import { Screen, TabTitle } from '@/components/Screen';
import { Art, Medal, Recovery, RoundButton, Skeleton, Text, textStyle, toast } from '@/components/ui';
import { useGoals, useToday } from '@/lib/goals';
import {
  amountLabel,
  dayLabel,
  dayNutrients,
  loadDay,
  logNutrients,
  MEAL_LABEL,
  MEAL_TYPES,
  mealTypeNow,
  parseQuickLog,
  recipeItem,
  useMealDay,
  type MealDraft,
  type MealLog,
  type MealType,
} from '@/lib/meals';
import { colors, ICON_STROKE, radii, type } from '@/theme/tokens';

const STAMP: Record<MealType, LucideIcon> = { BREAKFAST: Sunrise, LUNCH: Sun, SNACK: Coffee, DINNER: Moon };
const ORDER = (l: MealLog) => MEAL_TYPES.indexOf(l.mealType ?? 'SNACK');

/** F6 Meals: the day's energy and diary, with quick entry at the bottom: type what you ate, or pick a recipe. */
export default function MealsScreen() {
  const today = useToday();
  const [chosen, setChosen] = useState<string | null>(null); // null is today, so midnight moves it along
  const date = chosen ?? today;
  const pick = (day: string) => setChosen(day === today ? null : day);
  const day = useMealDay(date);
  const { items: goals } = useGoals();
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [picking, setPicking] = useState<Pick<MealDraft, 'date' | 'mealType'> | null>(null);
  const [calendar, setCalendar] = useState(false);
  const [draft, setDraft] = useState<MealDraft | null>(null);

  const past = date !== today;
  const logs = [...(day?.logs ?? [])].sort((a, b) => ORDER(a) - ORDER(b) || (a.eatenAt ?? '').localeCompare(b.eatenAt ?? ''));
  // A day gone by has no "meal of the moment": start from the first one not logged yet.
  const suggested = past ? (MEAL_TYPES.find((m) => !logs.some((l) => l.mealType === m)) ?? 'SNACK') : mealTypeNow();

  async function read() {
    if (!text.trim() || reading) return;
    setReading(true);
    try {
      const { items, mealType } = await parseQuickLog(text.trim());
      setDraft({ date, mealType: mealType ?? suggested, items, source: 'QUICK_TEXT' });
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : String(e), kind: 'error' });
    } finally {
      setReading(false);
    }
  }

  const edit = (l: MealLog) =>
    setDraft({
      id: l.id,
      date: l.date,
      mealType: l.mealType ?? 'SNACK',
      items: (l.items ?? []).flatMap((i) => (i ? [i] : [])),
      source: l.source ?? 'QUICK_TEXT',
    });

  return (
    <Screen
      dock={
        <ComposerBar>
          <RoundButton icon={BookOpen} tone="plain" label="Log from your cookbook" onPress={() => setPicking({ date, mealType: suggested })} />
          <TextInput
            accessibilityLabel="What did you eat?"
            value={text}
            onChangeText={setText}
            placeholder="What did you eat?"
            placeholderTextColor={colors.muted}
            selectionColor={colors.maroon}
            maxLength={500}
            returnKeyType="done"
            onSubmitEditing={read}
            style={styles.input}
          />
          <ComposerAction icon={reading ? Loader : Plus} label={reading ? 'Reading your meal' : text.trim() ? 'Add this meal' : 'Add a meal'}
            disabled={reading}
            onPress={() => (text.trim() ? void read() : setDraft({ date, mealType: suggested, items: [], source: 'QUICK_TEXT' }))} />
        </ComposerBar>
      }>
      <TabTitle
        title="Meals"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${monthLabel(date, 'long')}. Choose a day`}
            onPress={() => setCalendar(true)}
            style={({ pressed }) => [styles.month, pressed && { opacity: 0.7 }]}>
            <Calendar size={17} strokeWidth={ICON_STROKE} color={colors.ink} />
            <Text variant="small" style={{ fontWeight: '700' }}>
              {monthLabel(date)}
            </Text>
          </Pressable>
        }
      />
      <WeekStrip date={date} today={today} onPick={pick} />
      <EnergyPanel
        title={past ? `Energy · ${dayLabel(date)}` : 'Energy today'}
        nutrients={dayNutrients(logs)}
        goals={past ? goals.filter((g) => g.goal.kind === 'NUTRIENT') : goals}
      />
      <View style={styles.head}>
        <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
          Meal diary
        </Text>
        {logs.length > 0 && (
          <Text variant="small" color="muted">
            kcal
          </Text>
        )}
      </View>

      {day?.status === 'error' && !logs.length ? (
        <Recovery
          art="envelope"
          title="Diary unavailable"
          message={day.error ?? 'Check your connection and try again.'}
          onRetry={() => void loadDay(date)}
        />
      ) : day?.status !== 'ready' && !logs.length ? (
        <View style={{ gap: 24 }}>
          {[0, 1].map((i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 13 }}>
              <Skeleton width={46} height={46} radius={23} />
              <View style={{ flex: 1, gap: 9 }}>
                <Skeleton width="40%" height={15} />
                <Skeleton width="65%" height={12} />
              </View>
            </View>
          ))}
        </View>
      ) : logs.length ? (
        <View>
          {logs.map((l, i) => (
            <Entry key={l.id} log={l} last={i === logs.length - 1} onPress={() => edit(l)} />
          ))}
        </View>
      ) : (
        <View style={{ alignItems: 'center', paddingVertical: 6 }}>
          <Art name="bowls" size={112} />
          <Text color="muted" align="center">
            Nothing logged {past ? 'this day' : 'yet today'}.
          </Text>
        </View>
      )}

      <MonthSheet
        visible={calendar}
        date={date}
        today={today}
        onClose={() => setCalendar(false)}
        onPick={(d) => {
          pick(d);
          setCalendar(false);
        }}
      />
      <RecipePicker
        visible={!!picking}
        onClose={() => setPicking(null)}
        onPick={(r) => {
          setPicking(null);
          setDraft({ date, mealType: suggested, ...picking, items: [recipeItem(r)], source: 'RECIPE' });
        }}
      />
      <MealSheet
        draft={draft}
        onBook={(into) => {
          setDraft(null);
          setPicking(into);
        }}
        onClose={() => setDraft(null)} onSaved={() => draft?.source === 'QUICK_TEXT' && !draft.id && setText('')} />
    </Screen>
  );
}

/** One meal on the day's timeline. */
function Entry({ log, last, onPress }: { log: MealLog; last: boolean; onPress: () => void }) {
  const meal = log.mealType ?? 'SNACK';
  const items = (log.items ?? []).flatMap((i) => (i ? [i] : []));
  const what = items.map((i) => (i.kind === 'RECIPE' || items.length === 1 ? `${i.name} · ${amountLabel(i)}` : `${amountLabel(i)} ${i.name}`)).join(', ');
  const kcal = Math.round(logNutrients(log).calories ?? 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${MEAL_LABEL[meal]}: ${what}, ${kcal} kilocalories`}
      accessibilityHint="Opens this meal to change or delete it"
      onPress={onPress}
      style={({ pressed }) => [styles.entry, pressed && { opacity: 0.6 }]}>
      {!last && (
        <Svg width={2} height={30} style={styles.link}>
          <Line x1={1} y1={0} x2={1} y2={30} stroke={colors.orange} strokeWidth={1} strokeDasharray="3 3" />
        </Svg>
      )}
      <Medal icon={STAMP[meal]} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="bodyStrong" style={{ fontSize: 16 }}>
          {MEAL_LABEL[meal]}
        </Text>
        <Text variant="small" color="muted" numberOfLines={2}>
          {what}
        </Text>
      </View>
      <Text variant="bodyStrong">{kcal.toLocaleString('en-IN')}</Text>
      <ChevronRight size={19} strokeWidth={ICON_STROKE} color={colors.maroon} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  month: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  head: { flexDirection: 'row', alignItems: 'center' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 76, paddingVertical: 8 },
  link: { position: 'absolute', left: 22, bottom: -15 },
  input: textStyle(type.body, { lineHeight: undefined, flex: 1, minWidth: 0, color: colors.ink, paddingVertical: 10, paddingHorizontal: 4 }, { outlineStyle: 'none' }),
});
