import { ArrowRight, Check } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';

import { Page, Pair, TopBar } from '@/components/Page';
import { Art, Button, Link, Meter, Rise, Text, type ArtName } from '@/components/ui';
import { formatMinutes, type IngredientLine, type RecipeStep } from '@/lib/recipes';
import { colors, radii } from '@/theme/tokens';

import { Checklist } from './Checklist';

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

/** The step-by-step reader: one instruction at a time, with the ingredients a tap away. The step is the caller's to keep. */
export function CookMode({
  visible,
  title,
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
  const at = Math.min(step, steps.length - 1);
  const s = steps[at];
  if (!s) return null;
  const last = at === steps.length - 1;
  const meta = stepMeta(s);
  const long = s.text.length;
  const size = long > 220 ? 19 : long > 120 ? 23 : long > 70 ? 27 : 31;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Page
        top={
          <TopBar
            close
            label={title}
            onBack={onClose}
            right={<Link title={pantry ? 'Back to step' : 'Ingredients'} onPress={() => setPantry(!pantry)} />}
          />
        }
        footer={
          pantry ? undefined : (
            <Pair>
              {at > 0 && <Button title="Previous" variant="secondary" grow onPress={() => onStep(at - 1)} />}
              <Button
                title={last ? 'Finish cooking' : 'Next step'}
                icon={last ? Check : ArrowRight}
                iconAfter={!last}
                grow
                onPress={() => (last ? onFinish() : onStep(at + 1))}
              />
            </Pair>
          )
        }>
        {pantry ? (
          <Checklist lines={ingredients} factor={factor} ticked={ticked} onTick={onTick} />
        ) : (
          <>
            <Meter progress={(at + 1) / steps.length} height={5} label={`Step ${at + 1} of ${steps.length}`} />
            <Rise key={at} style={styles.step}>
              <Text variant="eyebrow">
                Step {at + 1} of {steps.length}
              </Text>
              <Art name={artOf(s)} size={190} />
              <Text
                variant="title"
                align="center"
                accessibilityLiveRegion="polite"
                style={{ fontSize: size, lineHeight: Math.round(size * 1.18), letterSpacing: size > 24 ? -1 : -0.5 }}>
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
          </>
        )}
      </Page>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
