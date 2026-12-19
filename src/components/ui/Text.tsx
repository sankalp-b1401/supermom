import { StyleSheet, Text as RNText, type TextProps, type TextStyle } from 'react-native';

import { colors, fonts, type ColorName, type, type TypeVariant } from '@/theme/tokens';

export type AppTextProps = TextProps & {
  variant?: TypeVariant;
  color?: ColorName;
  align?: 'left' | 'center' | 'right';
};

const DEFAULT_COLOR: Partial<Record<TypeVariant, ColorName>> = {
  display: 'burgundy',
  greeting: 'burgundy',
  title: 'burgundy',
  sheet: 'burgundy',
  heading: 'burgundy',
  eyebrow: 'maroon',
};

/** The font file for a `fontWeight`. */
function familyFor(weight: TextStyle['fontWeight']) {
  const w = weight === 'bold' ? 700 : weight === 'normal' ? 400 : Number(weight);
  if (!(w >= 500)) return fonts.regular;
  return w < 650 ? fonts.medium : w < 750 ? fonts.bold : fonts.heavy;
}

/** Style for text drawn without this component (TextInput): the weight becomes a font file. */
export function textStyle(...styles: unknown[]): TextStyle {
  const { fontWeight, ...flat } = (StyleSheet.flatten(styles as TextStyle[]) ?? {}) as TextStyle;
  if (fontWeight && (!flat.fontFamily || flat.fontFamily.startsWith('DMSans'))) flat.fontFamily = familyFor(fontWeight);
  return flat;
}

/** The fonts have ½ ¼ ¾ but not these, so a phone would borrow them from another font. With the fraction slash, the
 * font builds them to match; the hair space keeps "2⅔" from reading as 22⁄3. */
const BUILT: Record<string, string> = { '⅓': '1⁄3', '⅔': '2⁄3', '⅛': '1⁄8' };
const withFractions = (s: string) =>
  s.replace(/(\d?)([⅓⅔⅛])/g, (_, whole: string, ch: string) => `${whole ? `${whole}\u200A` : ''}${BUILT[ch]}`);

/** All text in the app goes through this, so the type scale lives in one place. */
export function Text({ variant = 'body', color, align, style, children, ...rest }: AppTextProps) {
  const serif = type[variant].fontFamily === fonts.serif;
  return (
    <RNText
      {...rest}
      style={textStyle(
        type[variant],
        // The serif's lines are set tight: without this room Android cuts the tails of g, p and y on the last line.
        serif && styles.tails,
        { color: colors[color ?? DEFAULT_COLOR[variant] ?? 'ink'] },
        align && { textAlign: align },
        style,
      )}>
      {typeof children === 'string'
        ? withFractions(children)
        : Array.isArray(children)
          ? children.map((c) => (typeof c === 'string' ? withFractions(c) : c))
          : children}
    </RNText>
  );
}

const styles = StyleSheet.create({ tails: { paddingBottom: 5, marginBottom: -5 } });
