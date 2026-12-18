/**
 * Supermom design tokens. The ONLY place colours, spacing, radii and type are defined.
 * Palette = final palette from the plan (§ F0, decided 17 Dec 2026). Single light theme, no dark mode.
 */

export const colors = {
  maroon: '#8A1C3B', // primary: buttons, active tab, heading accent (logo wordmark)
  maroonInk: '#5E1228', // headings, dark surfaces, pressed states
  orange: '#C9592F', // secondary actions, highlights, progress (apron)
  orangeSoft: '#F6D3BD', // chips, selected rows
  cream: '#FCE7D4', // cards, agent bubbles (apron pocket)
  cream2: '#FFF4EA', // inputs, subtle fills
  background: '#FFFBF7', // screen background
  heart: '#E06A66', // celebrations, favourites (logo heart)
  ink: '#2A1A1E', // body text
  muted: '#6E5A5F', // secondary text
  line: '#EEDCCD', // borders, dividers
  ok: '#2F7D5B', // goal met
  warn: '#9A5B00', // over limit, needs checking
  info: '#22577A', // tips
  white: '#FFFFFF',
  skeleton: '#EFE3DA',
  scrim: 'rgba(42, 26, 30, 0.4)',
  alert: '#D7263D', // the red dot on a button with something unfinished behind it
  // Cookbook look (Home's "Add a recipe" card)
  burgundy: '#601329', // serif heading
  cocoa: '#321D21', // labels under the icons
} as const;

export type ColorName = keyof typeof colors;

/**
 * One colour per dish on the cooking timeline, always in this order. Checked for colour-blind separation between
 * neighbours; the timeline also names every dish, so colour is never the only clue. A 7th dish gets `colors.muted`.
 */
export const dishColors = ['#A3264A', '#D9822B', '#2A6F9E', '#3C9A6E', '#8C6BB8', '#B8860B'] as const;

/** 4-pt spacing scale. */
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

/** Type scale. System font for now (Roboto on Android); swap fontFamily here if we add a brand font. */
export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '800' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 11, lineHeight: 14, fontWeight: '500' },
} as const;

export type TypeVariant = keyof typeof type;

export const shadow = {
  card: {
    shadowColor: colors.maroonInk,
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  raised: {
    shadowColor: colors.maroon,
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
} as const;

export const theme = { colors, spacing, radii, type, shadow } as const;
export default theme;
