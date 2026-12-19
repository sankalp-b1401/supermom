import { Check } from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text, toast } from '@/components/ui';
import { LANGUAGE_LABEL, type RecipeLanguage } from '@/lib/translate';
import { colors, fonts, radii, shadow } from '@/theme/tokens';

/** Each language's icon: its short name, Hindi's in its own script. */
const GLYPH: Record<RecipeLanguage, string> = { ENGLISH: 'en', HINDI: 'हिं', HINGLISH: 'hn' };
const NAME = { ...LANGUAGE_LABEL, HINDI: 'Hindi' };
const WIDTH = 190;
const MARGIN = 19; // the bar's own side margin

function Glyph({ language, color }: { language: RecipeLanguage; color: 'maroon' | 'white' }) {
  return (
    <Text color={color} align="center" style={styles.glyph} maxFontSizeMultiplier={1}>
      {GLYPH[language]}
    </Text>
  );
}

/**
 * English, Hindi or Hinglish for a recipe's ingredients and steps: a filled circle showing the language in use,
 * which opens a small list. The language the recipe was written in comes first.
 */
export function LanguageMenu({
  value,
  options,
  busy,
  pick,
  small,
}: {
  value: RecipeLanguage;
  options: RecipeLanguage[];
  /** The one being translated. */
  busy: RecipeLanguage | null;
  pick: (l: RecipeLanguage) => Promise<void>;
  small?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const button = useRef<ComponentRef<typeof View>>(null);
  const [right, setRight] = useState<number | null>(null); // where the open list ends; null while closed
  const close = () => setRight(null);
  const choose = (l: RecipeLanguage) => {
    close();
    pick(l).catch((e) => toast({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
  };
  return (
    <>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={`Recipe language: ${NAME[value]}`}
        accessibilityState={{ expanded: right !== null, busy: !!busy, disabled: !!busy }}
        disabled={!!busy}
        onPress={() =>
          button.current?.measureInWindow((x, _y, w) => setRight(Math.max(MARGIN, Math.min(width - x - w, width - WIDTH - MARGIN))))
        }
        hitSlop={small ? 4 : undefined}
        style={({ pressed }) => [styles.button, small && styles.small, pressed && { opacity: 0.75 }]}>
        {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Glyph language={value} color="white" />}
      </Pressable>
      <Modal visible={right !== null} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Close" onPress={close} />
        <View style={[styles.menu, { top: insets.top + 60, right: right ?? MARGIN }]} accessibilityRole="menu">
          {options.map((l) => {
            const on = l === value;
            return (
              <Pressable
                key={l}
                accessibilityRole="menuitem"
                accessibilityLabel={NAME[l]}
                accessibilityState={{ selected: on }}
                onPress={() => choose(l)}
                style={({ pressed }) => [styles.row, (on || pressed) && { backgroundColor: colors.cream2 }]}>
                <View style={[styles.badge, on && styles.badgeOn]}>
                  <Glyph language={l} color={on ? 'white' : 'maroon'} />
                </View>
                <Text variant="label" style={{ flex: 1 }}>
                  {LANGUAGE_LABEL[l]}
                </Text>
                {on && <Check size={17} strokeWidth={2.25} color={colors.maroon} />}
              </Pressable>
            );
          })}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.maroon },
  small: { width: 36, height: 36, borderRadius: 18 },
  // A set width and no line limit: Android measures हिं too narrow and would show "…" for it.
  glyph: { width: 34, fontFamily: fonts.round, fontSize: 16, lineHeight: 24, letterSpacing: 0, top: 1.5 },
  menu: {
    position: 'absolute',
    width: WIDTH,
    padding: 6,
    gap: 2,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    ...shadow.card,
    shadowOpacity: 0.16,
    elevation: 6,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingLeft: 6, paddingRight: 12, borderRadius: radii.md },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream2,
  },
  badgeOn: { backgroundColor: colors.maroon },
});
