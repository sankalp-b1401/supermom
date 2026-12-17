import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Mascot } from '@/components/Mascot';
import { Button, Card, Chip, EmptyState, Input, ProgressRing, Sheet, Skeleton, Text, toast } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="caption" color="muted" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** Dev-only gallery of the base components, to check them on a real phone. */
export default function KitScreen() {
  const [sheet, setSheet] = useState(false);
  const [diet, setDiet] = useState('Vegetarian');
  const [crash, setCrash] = useState(false);
  if (crash) throw new Error('Test crash from the UI kit');

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Section title="Palette">
        <View style={styles.swatches}>
          {Object.entries(colors)
            .filter(([k]) => !['scrim', 'white', 'skeleton'].includes(k))
            .map(([k, v]) => (
              <View key={k} style={{ alignItems: 'center', width: 64 }}>
                <View style={[styles.swatch, { backgroundColor: v }]} />
                <Text variant="caption" color="muted">
                  {k}
                </Text>
              </View>
            ))}
        </View>
      </Section>

      <Section title="Type">
        <Text variant="display" color="maroon">Display</Text>
        <Text variant="title" color="maroonInk">Title</Text>
        <Text variant="heading">Heading</Text>
        <Text>Body text for recipe steps and chat.</Text>
        <Text variant="small" color="muted">Small secondary text</Text>
      </Section>

      <Section title="Buttons">
        <Button title="Save to my book" onPress={() => toast({ message: 'Recipe saved', kind: 'success' })} />
        <View style={styles.row}>
          <Button title="Share" variant="secondary" icon="link" />
          <Button title="Import" variant="accent" />
          <Button title="Skip" variant="ghost" />
        </View>
        <View style={styles.row}>
          <Button title="Loading" loading />
          <Button title="Disabled" disabled />
          <Button title="Small" size="sm" />
        </View>
      </Section>

      <Section title="Chips">
        <View style={styles.wrap}>
          {['Vegetarian', 'Eggetarian', 'Non-veg', 'Vegan', 'Jain'].map((d) => (
            <Chip key={d} label={d} selected={diet === d} onPress={() => setDiet(d)} />
          ))}
        </View>
      </Section>

      <Section title="Input">
        <Input label="Recipe link" placeholder="Paste a YouTube or blog link…" />
        <Input label="Servings" placeholder="2" error="Enter a number between 1 and 50" keyboardType="number-pad" />
      </Section>

      <Section title="Cards">
        <Card>
          <Text variant="bodyStrong">White card</Text>
          <Text variant="small" color="muted">Recipe cards, meal rows</Text>
        </Card>
        <Card tone="cream" onPress={() => toast('Card pressed')}>
          <Text variant="bodyStrong">Cream card (tap me)</Text>
          <Text variant="small" color="muted">Agent bubbles, Winter Kitchen</Text>
        </Card>
      </Section>

      <Section title="Progress rings">
        <View style={styles.row}>
          <ProgressRing progress={0.63} label="Protein" sublabel="38/60 g" />
          <ProgressRing progress={0.33} color="ok" label="Fruit" sublabel="1/3" />
          <ProgressRing progress={1.2} color="heart" label="Fat" sublabel="over" />
        </View>
      </Section>

      <Section title="Skeleton">
        <Card>
          <Skeleton width="60%" height={16} />
          <Skeleton width="90%" style={{ marginTop: spacing.sm }} />
          <Skeleton width="75%" style={{ marginTop: spacing.sm }} />
        </Card>
      </Section>

      <Section title="Toasts">
        <View style={styles.row}>
          <Button title="Info" size="sm" variant="secondary" onPress={() => toast({ message: 'Import started. I\'ll ping you.' })} />
          <Button title="Success" size="sm" variant="secondary" onPress={() => toast({ message: 'Goal met! 🎉', kind: 'success' })} />
          <Button
            title="Error"
            size="sm"
            variant="secondary"
            onPress={() =>
              toast({ message: "Couldn't reach the server.", kind: 'error', action: { label: 'Retry', onPress: () => toast('Retrying…') } })
            }
          />
        </View>
      </Section>

      <Section title="Sheet">
        <Button title="Open Add recipe sheet" variant="secondary" onPress={() => setSheet(true)} />
      </Section>

      <Section title="Mascot">
        <View style={styles.row}>
          <Mascot size={80} />
          <Mascot size={48} avatar />
          <Mascot size={32} avatar />
        </View>
      </Section>

      <Section title="Empty state">
        <Card>
          <EmptyState title="No goals yet" message="Pick a goal and I'll remind you." actionLabel="New goal" />
        </Card>
      </Section>

      <Section title="Error boundary">
        <Button title="Throw a test error" variant="ghost" icon="error" onPress={() => setCrash(true)} />
      </Section>

      <Sheet visible={sheet} onClose={() => setSheet(false)} title="Add a recipe">
        <Input placeholder="Paste a link or type the recipe…" multiline />
        <Button title="Import" fullWidth onPress={() => setSheet(false)} />
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxxl },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: { width: 44, height: 44, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line },
});
