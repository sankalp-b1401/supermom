import * as Haptics from 'expo-haptics';
import { ArrowLeft, ArrowRight, Check, ShoppingBag } from 'lucide-react-native';
import { useState, type ComponentProps } from 'react';
import { Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Page, TopBar } from '@/components/Page';
import { Art, Button, Meter, Rise, Sheet, Text, ToastInModal, type ArtName } from '@/components/ui';
import { formatMinutes, type IngredientLine, type RecipeStep } from '@/lib/recipes';
import { colors, ICON_STROKE, radii, spacing } from '@/theme/tokens';

import { Checklist } from './Checklist';
import { LanguageMenu } from './LanguageMenu';

export const RESOURCE_LABEL: Record<string, string> = {
  BURNER: 'Burner',
  OVEN: 'Oven',
  PRESSURE_COOKER: 'Pressure cooker',
  PARAAT: 'Paraat',
  MICROWAVE: 'Microwave',
};

/** "25 min · Burner" */
export const stepMeta = (s: RecipeStep) =>
  [s.durationMin ? formatMinutes(s.durationMin) : null, s.resource && s.resource !== 'NONE' ? RESOURCE_LABEL[s.resource] : null]
    .filter(Boolean)
    .join(' · ');

function artOf(s: RecipeStep): ArtName {
  if (s.resource === 'PRESSURE_COOKER' || /pressure|whistle/i.test(s.text)) return 'cooker';
  if (s.resource === 'OVEN' || s.resource === 'MICROWAVE' || /\b(rest|soak|marinate|wait|chill)\b/i.test(s.text)) return 'timer';
  return s.resource === 'BURNER' || /\b(heat|fry|cook|simmer|boil|saut|roast|crackle)/i.test(s.text) ? 'handi' : 'bowls';
}

/**
 * The step-by-step reader: one instruction at a time, with the ingredients a tap away. A tap on the right half of the
 * step goes on and on the left half goes back, like a story. The step is the caller's to keep.
 */
export function CookMode({
  visible,
  title,
  languages,
  steps,
  step,
  onStep,
  onClose,
  onFinish,
  ingredients,
  factor,
  ticked,
  onTick,
}: {
  visible: boolean;
  title: string;
  /** The same language button as on the recipe page. */
  languages?: ComponentProps<typeof LanguageMenu> | null;
  steps: RecipeStep[];
  step: number;
  onStep: (i: number) => void;
  onClose: () => void;
  onFinish: () => void;
  ingredients: (IngredientLine | null)[];
  factor: number;
  ticked: number[];
  onTick: (i: number) => void;
}) {
  const [pantry, setPantry] = useState(false);
  const { width } = useWindowDimensions();
  const at = Math.min(step, steps.length - 1);
  const s = steps[at];
  if (!s) return null;
  const last = at === steps.length - 1;
  const meta = stepMeta(s);
  const long = s.text.length;
  const hindi = /[ऀ-ॿ]/.test(s.text); // signs above and below the line: taller lines, no tightened letters
  const size = long > 220 ? 19 : long > 120 ? 23 : long > 70 ? 27 : 31;
  const turn = (to: number) => {
    if (to < 0 || to >= steps.length) return;
    if (Platform.OS !== 'web') Haptics.selectionAsync();
    onStep(to);
  };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Page
        top={
          <TopBar
            close
            label={title}
            onBack={onClose}
            right={
              <>
                {languages && <LanguageMenu {...languages} small />}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Ingredients"
                  hitSlop={4}
                  onPress={() => setPantry(true)}
                  style={({ pressed }) => [styles.bag, pressed && { opacity: 0.6 }]}>
                  <ShoppingBag size={28} strokeWidth={ICON_STROKE} color={colors.maroon} />
                </Pressable>
              </>
            }
          />
        }
        slim
        footer={
          <View style={styles.bar}>
            {at > 0 && (
              <Button
                title="Previous"
                accessibilityLabel="Previous step"
                icon={ArrowLeft}
                variant="secondary"
                size="sm"
                grow
                style={styles.turn}
                onPress={() => onStep(at - 1)}
              />
            )}
            <Button
              title={last ? 'Finish' : 'Next'}
              accessibilityLabel={last ? 'Finish cooking' : 'Next step'}
              icon={last ? Check : ArrowRight}
              iconAfter={!last}
              size="sm"
              grow
              style={styles.turn}
              onPress={() => (last ? onFinish() : onStep(at + 1))}
            />
          </View>
        }>
        <Meter progress={(at + 1) / steps.length} height={5} label={`Step ${at + 1} of ${steps.length}`} />
        {/* Not a button to a screen reader: Previous and Next below do the same. */}
        <Pressable accessible={false} style={styles.story} onPress={(e) => turn(e.nativeEvent.pageX < width / 2 ? at - 1 : at + 1)}>
          <Rise key={at} style={styles.step}>
            <Text variant="eyebrow">
              Step {at + 1} of {steps.length}
            </Text>
            <Art name={artOf(s)} size={190} />
            <Text
              variant="title"
              align="center"
              accessibilityLiveRegion="polite"
              style={{ fontSize: size, lineHeight: Math.round(size * (hindi ? 1.5 : 1.18)), letterSpacing: hindi ? 0 : size > 24 ? -1 : -0.5 }}>
              {s.text}
            </Text>
            {!!meta && (
              <View style={styles.meta}>
                <Text variant="small" style={{ fontWeight: '700' }}>
                  {meta}
                </Text>
              </View>
            )}
          </Rise>
        </Pressable>
      </Page>
      <Sheet visible={pantry} onClose={() => setPantry(false)} title="Ingredients" short>
        <Checklist lines={ingredients} factor={factor} ticked={ticked} onTick={onTick} />
      </Sheet>
      <ToastInModal />
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bag: { width: 36, height: 36, marginLeft: -6, alignItems: 'center', justifyContent: 'center' },
  turn: { height: 40, minHeight: 40, paddingVertical: 0 },
  // The whole area between the progress bar and the footer, out to the screen's edges.
  story: { flexGrow: 1, marginHorizontal: -spacing.gutter, marginTop: -18, marginBottom: -24, paddingHorizontal: spacing.gutter, paddingTop: 18 },
  step: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 24, paddingBottom: 24 },
  meta: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
});
