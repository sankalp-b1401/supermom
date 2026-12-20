import {
  ArrowUp,
  BookOpen,
  Calendar,
  ChevronRight,
  CircleAlert,
  Coffee,
  Mic,
  Moon,
  Sun,
  Sunrise,
  type LucideIcon,
} from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { ComposerAction, ComposerBar } from '@/components/AskBox';
import { VoiceRecorder } from '@/components/chat/Recorder';
import { EnergyPanel } from '@/components/meals/DayTotals';
import { monthLabel, MonthSheet, WeekStrip } from '@/components/meals/Days';
import { MealSheet } from '@/components/meals/MealSheet';
import { RecipePicker } from '@/components/meals/RecipePicker';
import { Screen, TabTitle } from '@/components/Screen';
import { Art, Medal, Recovery, RoundButton, Skeleton, Text, textStyle } from '@/components/ui';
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

/** F6 Meals: the day's energy and diary, with quick entry at the bottom: say what you ate, or pick a recipe. */
export default function MealsScreen() {
  const today = useToday();
  const [chosen, setChosen] = useState<string | null>(null); // null is today, so midnight moves it along
  const date = chosen ?? today;
  const pick = (day: string) => setChosen(day === today ? null : day);
  const day = useMealDay(date);
  const { items: goals } = useGoals();
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null); // why the text couldn't be read; stays until it changes
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [draft, setDraft] = useState<MealDraft | null>(null);

  const past = date !== today;
  const logs = [...(day?.logs ?? [])].sort((a, b) => ORDER(a) - ORDER(b) || (a.eatenAt ?? '').localeCompare(b.eatenAt ?? ''));
  // A day gone by has no "meal of the moment": start from the first one not logged yet.
  const suggested = past ? (MEAL_TYPES.find((m) => !logs.some((l) => l.mealType === m)) ?? 'SNACK') : mealTypeNow();

  async function read(said?: { uri: string }) {
    if ((!said && !text.trim()) || reading) return;
    Keyboard.dismiss();
    setProblem(null);
    setReading(true);
    try {
      const found = await parseQuickLog(text.trim(), said);
      setDraft({ date: found.date ?? date, mealType: found.mealType ?? suggested, items: found.items, source: 'QUICK_TEXT' });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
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
        <View style={{ gap: 8 }}>
          {problem && (
            <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.problem}>
              <CircleAlert size={18} strokeWidth={ICON_STROKE} color={colors.danger} />
              <Text variant="small" style={{ flex: 1 }}>
                {problem}
              </Text>
            </View>
          )}
          {recording ? (
            <ComposerBar slim recording>
              <VoiceRecorder
                slim
                maxMs={60_000}
                onCancel={() => setRecording(false)}
                onSend={(take) => {
                  setRecording(false);
                  void read(take);
                }}
              />
            </ComposerBar>
          ) : (
            <ComposerBar slim grows>
              <View style={{ flex: 1, justifyContent: 'center' }}>
                {/* not the box's own placeholder: that one wraps and scrolls on Android */}
                {!text && (
                  <Text color="muted" numberOfLines={1} style={styles.hint}>
                    {reading ? 'Reading your meal...' : 'I had 2 rotis and dal...'}
                  </Text>
                )}
                <TextInput
                  accessibilityLabel="What did you eat?"
                  value={text}
                  onChangeText={(t) => {
                    setText(t);
                    setProblem(null);
                  }}
                  selectionColor={colors.maroon}
                  editable={!reading}
                  multiline
                  submitBehavior="blurAndSubmit"
                  maxLength={500}
                  returnKeyType="done"
                  onSubmitEditing={() => void read()}
                  style={styles.input}
                />
              </View>
              <View style={styles.buttons}>
                {reading ? (
                  <View accessibilityLabel="Reading your meal" style={styles.reading}>
                    <ActivityIndicator color={colors.maroon} />
                  </View>
                ) : text.trim() ? (
                  <ComposerAction slim icon={ArrowUp} label="Review this meal" onPress={() => void read()} />
                ) : (
                  <>
                    <RoundButton
                      icon={Mic}
                      tone="plain"
                      label="Say what you ate"
                      onPress={() => {
                        setProblem(null);
                        setRecording(true);
                      }}
                    />
                    <ComposerAction slim icon={BookOpen} label="Log from your cookbook" onPress={() => setPicking(true)} />
                  </>
                )}
              </View>
            </ComposerBar>
          )}
        </View>
      }
    >
      <TabTitle
        title="Meals"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${monthLabel(date, 'long')}. Choose a day`}
            onPress={() => setCalendar(true)}
            style={({ pressed }) => [styles.month, pressed && { opacity: 0.7 }]}
          >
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
        visible={picking}
        onClose={() => setPicking(false)}
        onPick={(r) => {
          setPicking(false);
          setDraft({ date, mealType: suggested, items: [recipeItem(r)], source: 'RECIPE' });
        }}
      />
      <MealSheet draft={draft} onClose={() => setDraft(null)} onSaved={() => draft?.source === 'QUICK_TEXT' && !draft.id && setText('')} />
    </Screen>
  );
}

/** One meal on the day's timeline. */
function Entry({ log, last, onPress }: { log: MealLog; last: boolean; onPress: () => void }) {
  const meal = log.mealType ?? 'SNACK';
  const items = (log.items ?? []).flatMap((i) => (i ? [i] : []));
  const what = items
    .map((i) => (i.kind === 'RECIPE' || items.length === 1 ? `${i.name} · ${amountLabel(i)}` : `${amountLabel(i)} ${i.name}`))
    .join(', ');
  const kcal = logNutrients(log).calories; // blank when no source has values for the food
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${MEAL_LABEL[meal]}: ${what}, ${kcal == null ? 'no nutrition data' : `${Math.round(kcal)} kilocalories`}`}
      accessibilityHint="Opens this meal to change or delete it"
      onPress={onPress}
      style={({ pressed }) => [styles.entry, pressed && { opacity: 0.6 }]}
    >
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
      <Text variant="bodyStrong">{kcal == null ? '–' : Math.round(kcal).toLocaleString('en-IN')}</Text>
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
  hint: { position: 'absolute', left: 13, right: 4, pointerEvents: 'none' },
  // Grows with the text up to about six lines, then scrolls.
  input: textStyle(
    type.body,
    {
      lineHeight: undefined,
      minHeight: 44,
      maxHeight: 148,
      color: colors.ink,
      paddingVertical: 10,
      paddingLeft: 13,
      paddingRight: 8,
      textAlignVertical: 'center',
    },
    { outlineStyle: 'none', fieldSizing: 'content', resize: 'none' },
  ),
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44 },
  reading: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  problem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.outline,
    backgroundColor: colors.white,
  },
});
