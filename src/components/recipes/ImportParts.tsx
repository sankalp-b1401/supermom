import { Image } from 'expo-image';
import { CircleCheck, CircleDashed, LoaderCircle, Mic, ScanText, Trash2 } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { Page, TopBar } from '@/components/Page';
import { Button, Input, Link, Rise, RoundButton, Segments, Text } from '@/components/ui';
import type { FormRow, FormValue } from '@/lib/imports';
import { amountText, parseIngredient } from '@/lib/recipes';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

export const MAX_PHOTOS = 4;
const STAGES = ['Choose source', 'Add details', 'Review', 'Saved'] as const;
const native = Platform.OS !== 'web';

/** One step of saving a recipe: where you are of the four stages, the step's title, its content and its actions. */
export function ImportPage({
  stage,
  title,
  onBack,
  onClose,
  footer,
  children,
}: {
  stage: 1 | 2 | 3 | 4;
  title: string;
  onBack: () => void;
  onClose: () => void;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  // The assistant's questions can be long; shorter type keeps them readable.
  const size = title.length > 160 ? 19 : title.length > 80 ? 23 : title.length > 44 ? 27 : 33;
  return (
    <Page
      top={
        <>
          <TopBar label="Save a recipe" onBack={onBack} right={<Link title="Close" onPress={onClose} />} />
          <Segments at={stage} of={4} />
        </>
      }
      footer={footer}
      contentStyle={{ gap: 24, paddingTop: 24 }}>
      <Rise key={title} style={{ alignItems: 'center', gap: 20 }}>
        <Text variant="eyebrow" align="center">
          {STAGES[stage - 1]}
        </Text>
        <Text
          variant="title"
          align="center"
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={[styles.title, size < 33 && { fontSize: size, lineHeight: Math.round(size * 1.2), letterSpacing: -0.5 }]}>
          {title}
        </Text>
      </Rise>
      {children}
    </Page>
  );
}

/** The large microphone; its rings breathe while it listens. */
export function Listening({ on }: { on: boolean }) {
  const still = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on || still) {
      pulse.setValue(0);
      return;
    }
    const step = (toValue: number) =>
      Animated.timing(pulse, { toValue, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: native });
    const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
    loop.start();
    return () => loop.stop();
  }, [on, still, pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] });
  return (
    <View style={styles.sound} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.ring, { width: 214, backgroundColor: colors.cream2, transform: [{ scale }] }]} />
      <Animated.View style={[styles.ring, { width: 166, backgroundColor: colors.cream, transform: [{ scale }] }]} />
      <View style={[styles.ring, { width: 130, backgroundColor: colors.maroon }]}>
        <Mic size={34} strokeWidth={ICON_STROKE} color={colors.white} />
      </View>
    </View>
  );
}

function Spinner() {
  const still = useReducedMotion();
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1300, easing: Easing.linear, useNativeDriver: native }));
    loop.start();
    return () => loop.stop();
  }, [still, turn]);
  return (
    <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
      <LoaderCircle size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
    </Animated.View>
  );
}

/** What the import is doing: each stage done, under way or to come. `at` counts the finished ones. */
export function Progress({ rows, at }: { rows: string[]; at: number }) {
  return (
    <View style={styles.progress} accessibilityLiveRegion="polite">
      {rows.map((r, i) => (
        <View
          key={r}
          accessible
          accessibilityLabel={`${r}: ${i < at ? 'done' : i === at ? 'in progress' : 'to do'}`}
          style={styles.progressRow}>
          {i < at ? (
            <CircleCheck size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
          ) : i === at ? (
            <Spinner />
          ) : (
            <CircleDashed size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
          )}
          <Text style={{ flex: 1 }}>{r}</Text>
        </View>
      ))}
    </View>
  );
}

const startOf = (r: FormRow) => (r.kind === 'text' ? (r.text ?? '') : r.quantity ? amountText(r.quantity, r.unit) : '');

/** What the recipe leaves out, one line each, starting from Supermom's estimates: change them, accept them, or clear them. */
export function GapForm({ rows, busy, onSubmit }: { rows: FormRow[]; busy: boolean; onSubmit: (values: FormValue[]) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.id, startOf(r)])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const edited = rows.some((r) => values[r.id] !== startOf(r));
  const submit = () => {
    const wrong: Record<string, string> = {};
    const out = rows.map((r): FormValue => {
      const text = values[r.id].trim();
      if (!text) return { id: r.id, blank: true };
      if (r.kind === 'text') return { id: r.id, text };
      if (text === startOf(r)) return { id: r.id, text, quantity: r.quantity, unit: r.unit };
      const { quantity, unit } = parseIngredient(text);
      if (!quantity) wrong[r.id] = r.kind === 'servings' ? 'How many people?' : 'Add a number, like 2 tbsp';
      else if (r.kind === 'servings' && (quantity % 1 || quantity > 100)) wrong[r.id] = 'A whole number up to 100';
      return { id: r.id, text, quantity: quantity ?? undefined, unit: r.kind === 'servings' ? undefined : (unit ?? undefined) };
    });
    setErrors(wrong);
    if (!Object.keys(wrong).length) onSubmit(out);
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={styles.gaps}>
        {rows.map((r) => (
          <View key={r.id} style={styles.gap}>
            <Text variant="label" style={{ flex: 1 }}>
              {r.label}
            </Text>
            <View style={{ width: 128 }}>
              <Input
                compact
                accessibilityLabel={r.kind === 'servings' ? 'How many people it serves' : `${r.label}, amount`}
                value={values[r.id]}
                onChangeText={(t) => setValues((v) => ({ ...v, [r.id]: t }))}
                error={errors[r.id]}
                editable={!busy}
                placeholder="Leave blank"
                autoCapitalize="none"
                keyboardType={r.kind === 'servings' ? 'number-pad' : 'default'}
                selectTextOnFocus
              />
            </View>
          </View>
        ))}
      </View>
      <Button title={edited ? 'Use these amounts' : 'Use these estimates'} fullWidth loading={busy} onPress={submit} />
      <Link title="Leave them all blank" disabled={busy} onPress={() => onSubmit(rows.map((r) => ({ id: r.id, blank: true })))} />
    </View>
  );
}

export type Photo = { uri: string; mimeType?: string | null };

/** The photos about to be read, in reading order: one large, the rest to tap. */
export function PhotoPages({
  photos,
  onAdd,
  onRemove,
  onBack,
  onRead,
}: {
  photos: Photo[];
  onAdd: () => void;
  onRemove: (uri: string) => void;
  onBack: () => void;
  onRead: () => void;
}) {
  const { height } = useWindowDimensions();
  const [picked, setPicked] = useState(0);
  const current = Math.max(0, Math.min(picked, photos.length - 1));
  const shown = photos[current];
  if (!shown) return null;
  const n = photos.length;
  return (
    <Page
      top={<TopBar label="Check your photos" onBack={onBack} />}
      footer={<Button title={n === 1 ? 'Read this page' : n === 2 ? 'Read both pages' : `Read all ${n} pages`} icon={ScanText} fullWidth onPress={onRead} />}>
      <Image
        source={{ uri: shown.uri }}
        style={[styles.large, { height: Math.max(220, height * 0.48) }]}
        contentFit="contain"
        accessibilityLabel={`Page ${current + 1}`}
      />
      <View style={styles.between}>
        <Text variant="label">
          Pages · {n} of {MAX_PHOTOS}
        </Text>
        {n < MAX_PHOTOS && <Link title="Add page" onPress={onAdd} />}
      </View>
      <View style={styles.strip}>
        {photos.map((p, i) => (
          <Pressable
            key={p.uri}
            accessibilityRole="button"
            accessibilityLabel={`Page ${i + 1}`}
            accessibilityState={{ selected: i === current }}
            onPress={() => setPicked(i)}
            style={[styles.thumb, i === current && n > 1 && styles.thumbOn]}>
            <Image source={{ uri: p.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          </Pressable>
        ))}
        <RoundButton icon={Trash2} label={`Remove page ${current + 1}`} onPress={() => onRemove(shown.uri)} />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  title: { maxWidth: 340 },
  sound: { height: 214, alignItems: 'center', justifyContent: 'center', marginVertical: 8 },
  ring: { position: 'absolute', aspectRatio: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  progress: { backgroundColor: colors.cream2, borderRadius: 24, paddingVertical: 20, paddingHorizontal: 26, gap: 20 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  gaps: { backgroundColor: colors.cream2, borderRadius: radii.xl, paddingLeft: 16, paddingRight: 10, paddingVertical: 8 },
  gap: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 3 },
  large: { width: '100%', borderRadius: radii.lg, backgroundColor: colors.cream2 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  strip: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  thumb: { width: 64, height: 64, borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.cream },
  thumbOn: { borderWidth: 2, borderColor: colors.maroon },
});
