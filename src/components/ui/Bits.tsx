import { Image } from 'expo-image';
import { ChevronDown, ChevronRight, Info, RefreshCw, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { colors, ICON_STROKE, radii, type ColorName } from '@/theme/tokens';

import { Art, type ArtName } from './Art';
import { Button } from './Button';
import { Rise } from './Rise';
import { Text } from './Text';

/** Round 44 px button: Back, Close, Add, Favourite. */
export function RoundButton({
  icon: Icon,
  label,
  onPress,
  tone = 'white',
  color,
  fill,
  selected,
  disabled,
  children,
}: {
  icon: LucideIcon;
  label: string;
  onPress?: () => void;
  tone?: 'white' | 'maroon' | 'plain';
  color?: string;
  fill?: string;
  selected?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.round,
        tone === 'white' && styles.roundWhite,
        tone === 'maroon' && styles.roundMaroon,
        (pressed || disabled) && { opacity: disabled ? 0.4 : 0.75 },
      ]}>
      <Icon size={21} strokeWidth={ICON_STROKE} color={color ?? (tone === 'maroon' ? colors.white : colors.maroon)} fill={fill ?? 'none'} />
      {children}
    </Pressable>
  );
}

/** A text action: "All ways", "New chat", "Close". */
export function Link({
  title,
  onPress,
  color = 'maroon',
  icon: Icon,
  iconAfter: After,
  disabled,
  align = 'center',
  label,
}: {
  title: string;
  onPress?: () => void;
  color?: ColorName;
  icon?: LucideIcon;
  iconAfter?: LucideIcon;
  disabled?: boolean;
  align?: 'left' | 'center' | 'right';
  /** For screen readers, when the title alone isn't clear. */
  label?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.link,
        { alignSelf: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center' },
        (pressed || disabled) && { opacity: 0.5 },
      ]}>
      {Icon && <Icon size={18} strokeWidth={ICON_STROKE} color={colors[color]} />}
      <Text variant="label" color={color}>
        {title}
      </Text>
      {After && <After size={17} strokeWidth={ICON_STROKE} color={colors[color]} />}
    </Pressable>
  );
}

/** A progress track. `progress` is 0 to 1; more than 1 shows full. */
export function Meter({
  progress,
  color = 'orange',
  height = 6,
  dark,
  label,
}: {
  progress: number;
  color?: ColorName;
  height?: number;
  /** On a burgundy panel. */
  dark?: boolean;
  label?: string;
}) {
  const p = Math.max(0, Math.min(1, progress || 0));
  return (
    <View
      accessible={!!label}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }}
      style={{ height, borderRadius: 10, overflow: 'hidden', backgroundColor: dark ? 'rgba(255,255,255,0.22)' : colors.line }}>
      <View style={{ height, width: `${p * 100}%`, borderRadius: 10, backgroundColor: dark ? colors.orangeSoft : colors[color] }} />
    </View>
  );
}

/** Round cream badge behind an icon at the start of a row. */
export function Medal({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <View style={styles.medal}>
      <Icon size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
    </View>
  );
}

/** A row in a list: medal or picture, title and note, then an arrow or whatever `right` is. Separated by `line`. */
export function Row({
  icon,
  left,
  title,
  note,
  onPress,
  right,
  line,
  label,
  onLongPress,
  serif,
  light,
}: {
  icon?: LucideIcon;
  left?: ReactNode;
  title: string;
  note?: string;
  onPress?: () => void;
  right?: ReactNode;
  /** A separator above it. */
  line?: boolean;
  label?: string;
  onLongPress?: () => void;
  /** The title is a dish name. */
  serif?: boolean;
  /** A quieter title, for a list of many. */
  light?: boolean;
}) {
  const inside = (
    <>
      {left ?? (icon && <Medal icon={icon} />)}
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant={serif ? 'dish' : 'bodyStrong'} style={!serif && { fontSize: light ? 15 : 16, fontWeight: light ? '500' : undefined }} numberOfLines={2}>
          {title}
        </Text>
        {!!note && (
          <Text variant="small" color="muted" numberOfLines={2}>
            {note}
          </Text>
        )}
      </View>
      {right ?? (onPress && <ChevronRight size={19} strokeWidth={ICON_STROKE} color={colors.maroon} />)}
    </>
  );
  const look = [styles.row, line && styles.rowLine];
  if (!onPress) return <View style={look}>{inside}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [look, pressed && { opacity: 0.6 }]}>
      {inside}
    </Pressable>
  );
}

/** Underlined section tabs. */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly { key: T; label: string }[]; value: T; onChange: (k: T) => void }) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.key === value;
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            hitSlop={{ left: 6, right: 6 }}
            onPress={() => onChange(t.key)}
            style={[styles.tab, on && styles.tabOn]}>
            <Text variant="small" color={on ? 'maroon' : 'muted'} numberOfLines={1} style={[styles.tabText, on && { fontWeight: '700' }]}>
              {t.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The stage bars at the top of adding a recipe. */
export function Segments({ at, of }: { at: number; of: number }) {
  return (
    <View
      style={styles.segments}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${at} of ${of}`}
      accessibilityValue={{ min: 0, max: of, now: at }}>
      {Array.from({ length: of }, (_, i) => (
        <View key={i} style={[styles.segment, i < at && { backgroundColor: colors.orange }]} />
      ))}
    </View>
  );
}

/** A heading that opens and closes what's under it. */
export function Disclosure({ title, children, open: startOpen = false }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <View style={styles.disclosure}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.summary}>
        <Text variant="bodyStrong" color="maroonInk" style={{ flex: 1 }}>
          {title}
        </Text>
        <ChevronDown size={18} strokeWidth={ICON_STROKE} color={colors.maroonInk} style={open && { transform: [{ rotate: '180deg' }] }} />
      </Pressable>
      {open && <Rise style={{ paddingBottom: 16, gap: 12 }}>{children}</Rise>}
    </View>
  );
}

/** A short amber note: something to check, or a tip. */
export function Notice({ icon: Icon = Info, children, right }: { icon?: LucideIcon; children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.notice}>
      <Icon size={20} strokeWidth={ICON_STROKE} color={colors.warn} />
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <Text variant="small" color="warn" style={{ fontSize: 14 }}>{children}</Text> : children}</View>
      {right}
    </View>
  );
}

/** Something didn't load: what it was, and the way to try again. */
export function Recovery({
  art,
  title,
  message,
  onRetry,
  retryTitle = 'Try again',
  children,
}: {
  art: ArtName;
  title: string;
  message: string;
  onRetry?: () => void;
  retryTitle?: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.recovery} accessibilityRole="alert">
      <Art name={art} size={134} />
      <View style={{ gap: 2 }}>
        <Text variant="title">{title}</Text>
        <Text color="muted">{message}</Text>
      </View>
      {onRetry && <Button title={retryTitle} icon={RefreshCw} fullWidth onPress={onRetry} />}
      {children}
    </View>
  );
}

/** Nothing here yet, inside a page or a chat: a drawing, a title and a line of help. */
export function Blank({ art, size = 148, title, message, children }: { art: ArtName; size?: number; title: string; message?: string; children?: ReactNode }) {
  return (
    <View style={styles.blank}>
      <Art name={art} size={size} />
      <Text variant="title" align="center">
        {title}
      </Text>
      {!!message && (
        <Text color="muted" align="center" style={{ maxWidth: 285 }}>
          {message}
        </Text>
      )}
      {children}
    </View>
  );
}

/** On/off switch in the app's colours, the same on every phone. */
export function Toggle({ value, onChange, label, disabled }: { value: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={10}
      onPress={() => onChange(!value)}
      style={[styles.toggle, value && styles.toggleOn, disabled && { opacity: 0.5 }]}>
      <View style={styles.knob} />
    </Pressable>
  );
}

/** The person's initial. */
export function Avatar({ name, size = 46, dark }: { name?: string | null; size?: number; dark?: boolean }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }, dark && { backgroundColor: colors.burgundy }]}>
      <Text variant="dish" color={dark ? 'white' : 'burgundy'} style={{ fontSize: size * 0.46, lineHeight: size * 0.56, letterSpacing: 0 }}>
        {(name?.trim()[0] ?? 'S').toUpperCase()}
      </Text>
    </View>
  );
}

const apron = require('@/assets/images/mascot.png');
/** The apron from the logo. `tilt`: it leans and settles as the page opens. */
export function Apron({ width, tilt }: { width: number; tilt?: boolean }) {
  const still = useReducedMotion();
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!tilt || still) return;
    Animated.timing(t, { toValue: 1, duration: 600, delay: 250, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [t, tilt, still]);
  const rotate = t.interpolate({ inputRange: [0, 0.35, 0.7, 1], outputRange: ['0deg', '-7deg', '5deg', '0deg'] });
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ transformOrigin: 'bottom', transform: [{ rotate }] }}>
      <Image source={apron} style={{ width, height: (width * 706) / 605 }} contentFit="contain" />
    </Animated.View>
  );
}

export function Separator(props: ViewProps) {
  return <View {...props} style={[styles.separator, props.style]} />;
}

const styles = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  roundWhite: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  roundMaroon: { backgroundColor: colors.maroon },
  link: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  medal: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingVertical: 13 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.line },
  tabs: { flexDirection: 'row', justifyContent: 'space-between', gap: 13, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.background },
  tab: { minHeight: 47, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent', flexShrink: 1 },
  tabOn: { borderBottomColor: colors.maroon },
  tabText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  segments: { flexDirection: 'row', gap: 5, paddingHorizontal: 20, paddingVertical: 10 },
  segment: { flex: 1, height: 4, borderRadius: 5, backgroundColor: colors.line },
  disclosure: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  summary: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: colors.cream2, borderRadius: 20, padding: 16 },
  recovery: { backgroundColor: colors.cream2, borderRadius: radii.sheet, padding: 32, gap: 15 },
  blank: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 32, paddingHorizontal: 10 },
  toggle: { width: 42, height: 25, borderRadius: 16, padding: 3, backgroundColor: '#DCCBC0', alignItems: 'flex-start' },
  toggleOn: { backgroundColor: colors.maroon, alignItems: 'flex-end' },
  knob: { width: 19, height: 19, borderRadius: 10, backgroundColor: colors.white },
  avatar: { backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.white, ...({ boxShadow: `0 0 0 1px ${colors.line}` } as object) },
  separator: { height: 1, backgroundColor: colors.line },
});
