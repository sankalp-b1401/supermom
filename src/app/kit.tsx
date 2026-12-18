import { Heart } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { Page, TopBar } from '@/components/Page';
import {
  Art,
  Button,
  Chip,
  Chips,
  Input,
  Meter,
  Notice,
  RoundButton,
  Row,
  Sheet,
  Skeleton,
  Stepper,
  Text,
  toast,
  Toggle,
  type ArtName,
} from '@/components/ui';
import { colors } from '@/theme/tokens';

const ART: ArtName[] = ['handi', 'book', 'turmeric', 'envelope', 'cooker', 'water', 'bowls', 'basket', 'timer'];

/** Dev-only gallery of the base components, to check them on a real phone. */
export default function KitScreen() {
  const [sheet, setSheet] = useState(false);
  const [on, setOn] = useState(true);
  const [n, setN] = useState(2);
  const [crash, setCrash] = useState(false);
  if (crash) throw new Error('Test crash from the UI kit');
  return (
    <Page top={<TopBar label="UI kit" />}>
      <Chips>
        {Object.entries(colors).map(([name, value]) => (
          <View key={name} style={{ width: 72, gap: 4 }}>
            <View style={{ height: 40, borderRadius: 10, backgroundColor: value, borderWidth: 1, borderColor: colors.line }} />
            <Text variant="caption">{name}</Text>
          </View>
        ))}
      </Chips>
      {(['display', 'greeting', 'title', 'sheet', 'heading', 'dish', 'body', 'bodyStrong', 'label', 'small', 'caption', 'eyebrow'] as const).map((v) => (
        <Text key={v} variant={v}>
          {v}
        </Text>
      ))}
      <Chips>
        {ART.map((a) => (
          <Art key={a} name={a} size={96} />
        ))}
      </Chips>
      <Button title="Primary" onPress={() => toast({ kind: 'success', message: 'A toast' })} />
      <Button title="Secondary" variant="secondary" onPress={() => setSheet(true)} />
      <Button title="Danger: test the crash screen" variant="danger" onPress={() => setCrash(true)} />
      <Chips>
        <Chip label="On" selected multi={on} onPress={() => setOn(!on)} />
        <Chip label="Off" onPress={() => setOn(!on)} />
        <RoundButton icon={Heart} label="Like" />
        <Toggle label="Toggle" value={on} onChange={setOn} />
        <Stepper label="things" value={String(n)} onMinus={() => setN(n - 1)} onPlus={() => setN(n + 1)} />
      </Chips>
      <Input label="Field" hint="A hint" />
      <Input label="Field" error="An error" />
      <Meter progress={0.6} />
      <Notice>A notice</Notice>
      <Row icon={Heart} title="A row" note="With a note" onPress={() => setSheet(true)} />
      <Skeleton height={20} />
      <Sheet visible={sheet} onClose={() => setSheet(false)} title="A sheet">
        <Text color="muted">Something inside it.</Text>
      </Sheet>
    </Page>
  );
}
