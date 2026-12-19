/**
 * Supermom design tokens. The ONLY place colours, spacing, radii and type are defined.
 * Palette = final palette from the plan (§ F0, decided 17 Dec 2026) and the redesign. Single light theme, no dark mode.
 */

export const colors = {
  maroon: '#8A1C3B', // primary: buttons, active tab, heading accent (logo wordmark)
  maroonInk: '#5E1228', // headings, dark surfaces, pressed states
  orange: '#C9592F', // secondary actions, highlights, progress (apron)
  orangeSoft: '#F6D3BD', // chips, selected rows
  cream: '#FCE7D4', // cards, icon medals (apron pocket)
  cream2: '#FFF4EA', // inputs, subtle fills
  background: '#FFFBF7', // screen background
  heart: '#E06A66', // celebrations, favourites (logo heart)
  ink: '#2A1A1E', // body text
  muted: '#6E5A5F', // secondary text
  taupe: '#846C5D', // the tabs you're not on
  placeholder: '#B8A79D', // example text in an empty field: light enough not to look filled in
  barLine: '#DFC4B1', // the chat bar's outline
  line: '#EEDCCD', // borders, dividers
  ok: '#2F7D5B', // goal met
  warn: '#9A5B00', // over limit, needs checking
  info: '#22577A', // tips
  white: '#FFFFFF',
  skeleton: '#EFE3DA',
  scrim: 'rgba(42, 26, 30, 0.4)',
  alert: '#D7263D', // the red dot on a button with something unfinished behind it
  danger: '#AC2038', // destructive text
  // the current design
  comet: '#F0A27C', // the shooting stars' tails, on burgundy
  burgundy: '#601329', // serif titles, dark feature panels, selected chips, the user's chat bubble
  border: '#E2CFC0', // field outlines
  outline: '#DCBFAE', // outlined buttons
  grabber: '#D5BBAA', // sheet handle
  cocoa: '#321D21', // labels under the icons
  // Home's goals card
  paper: '#FFFDFA', // the part you tap, on gingham
  peach: '#FCEDDF', // behind a goal's icon
  blush: '#F9E6DD', // the quieter of two buttons
  track: '#E9D1BF', // an empty progress bar
  dash: '#E9D4C5', // between two goals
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
  gutter: 20, // page side margin
} as const;

export const radii = {
  sm: 8,
  md: 13, // fields
  lg: 18,
  xl: 22, // tiles
  panel: 26, // dark feature panels, tab bar
  sheet: 32,
  pill: 999,
} as const;

/**
 * Bundled fonts (assets/fonts), one file per weight: Android can't pick a weight out of a variable font, and would fake
 * a bold on top of these. So text never sets `fontWeight` natively; the Text component turns it into one of these.
 */
export const fonts = {
  regular: 'DMSans-400',
  medium: 'DMSans-600',
  bold: 'DMSans-670',
  heavy: 'DMSans-760',
  serif: 'Fraunces-580',
  serifLight: 'Fraunces-430', // the greeting
  round: 'Baloo2-500', // the language icons. The file only has the letters of en, hn, हिं and हिंदी
} as const;

/** Line icons are Lucide, at this stroke. */
export const ICON_STROKE = 1.75;

/**
 * Type scale. Fraunces for titles, dish names and big numbers; DM Sans for everything else. Serif lines are about 1.17
 * times their size: Android cuts off the tails of y and g in anything tighter.
 */
export const type = {
  display: { fontFamily: fonts.serif, fontSize: 42, lineHeight: 49, letterSpacing: -1.7 },
  greeting: { fontFamily: fonts.serifLight, fontSize: 24, lineHeight: 28, letterSpacing: -0.6 },
  title: { fontFamily: fonts.serif, fontSize: 33, lineHeight: 39, letterSpacing: -1.35 },
  sheet: { fontFamily: fonts.serif, fontSize: 26, lineHeight: 31, letterSpacing: -0.7 },
  heading: { fontFamily: fonts.serif, fontSize: 23, lineHeight: 27, letterSpacing: -0.7 },
  dish: { fontFamily: fonts.serif, fontSize: 19, lineHeight: 22, letterSpacing: -0.55 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, letterSpacing: -0.16 },
  bodyStrong: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 21, letterSpacing: -0.16 },
  label: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, letterSpacing: -0.16 },
  small: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, letterSpacing: -0.16 },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, letterSpacing: -0.1 },
  eyebrow: { fontFamily: fonts.heavy, fontSize: 11, lineHeight: 15, letterSpacing: 1.55, textTransform: 'uppercase' },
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

export const theme = { colors, spacing, radii, fonts, type, shadow } as const;
export default theme;
