import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { Text } from '@/components/ui';
import { setArriving, useArriving } from '@/lib/arrival';
import { useGoals, useToday } from '@/lib/goals';
import { useLoadedDays } from '@/lib/meals';
import { useRecipeBook } from '@/lib/recipes';
import { useReminders } from '@/lib/reminders';
import { useSession } from '@/providers/SessionProvider';
import { colors } from '@/theme/tokens';

const flying = require('@/assets/images/mascot-flying.webp'); // one second of cape, repeating

const LEAST_MS = 1800; // long enough to see her, when everything loads at once
const MOST_MS = 15000; // on a very slow connection the dashboard takes over with its own loading places
const LEAVE_MS = 650;
const ART = 320; // the image's box, for a 390-wide phone

const CLIMB = (44 * Math.PI) / 180;
const FALL = CLIMB * 0.8; // the sky goes the other way: right to left and down
const DX = -Math.cos(FALL);
const DY = Math.sin(FALL);
const SPAN = 1050; // a star's whole crossing, longer than the screen's diagonal
const FALL_DEG = (-FALL * 180) / Math.PI;

/** Where a star is: `along` its crossing (0 to 1) and how far to the `side` of the middle line. */
const place = (along: number, side: number) => ({
  left: DX * (along - 0.5) * SPAN + DY * side,
  top: DY * (along - 0.5) * SPAN - DX * side,
});

// The same sky every time.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const scatter = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    along: (i + random() * 0.7) / n,
    side: (((i * 0.618 + 0.13) % 1) - 0.5) * 900,
    size: random(),
  }));
const ALL = scatter(44);
const DOTS = [0, 1].map((half) => ALL.filter((_, i) => i % 2 === half)); // two halves, twinkling in turn
const SPARKS = scatter(13);
/** Shooting stars: none crosses the words, and the two near ones pass in front of her. */
const COMETS = [-400, -262, -120, 40, 150, 352].map((side, i) => ({ side, from: [0.05, 0.55, 0.3, 0.8, 0.18, 0.68][i], secs: 2, tail: 120, r: 8 }));
const NEAR = [-345, 372].map((side, i) => ({ side, from: [0.1, 0.6][i], secs: 4 / 3, tail: 210, r: 12 }));

const fivePoints = (r: number) =>
  `M${Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 ? r / 2 : r;
    return `${(Math.cos(a) * d).toFixed(1)} ${(Math.sin(a) * d).toFixed(1)}`;
  }).join('L')}Z`;

function useLoop(secs: number, still: boolean) {
  const t = useSharedValue(0);
  useEffect(() => {
    if (!still) t.value = withRepeat(withTiming(1, { duration: secs * 1000, easing: Easing.linear }), -1);
  }, [t, secs, still]);
  return t;
}

/** A layer of small stars that drifts by one whole crossing and starts again; drawn twice, so there is no seam. */
function Drift({ stars, secs, twinkle, still, dots }: { stars: typeof SPARKS; secs: number; twinkle: number; still: boolean; dots?: boolean }) {
  const t = useLoop(secs, still);
  const shine = useLoop(2, still);
  const style = useAnimatedStyle(() => ({
    opacity: 0.65 + 0.3 * Math.sin(2 * Math.PI * (shine.value + twinkle)),
    transform: [{ translateX: DX * SPAN * t.value }, { translateY: DY * SPAN * t.value }],
  }));
  return (
    <Animated.View style={[styles.middle, style]}>
      {[0, -1].flatMap((turn) =>
        stars.map((s) => {
          const at = place(s.along + turn, s.side);
          const r = dots ? 1 + s.size * 1.5 : 4 + s.size * 5;
          if (dots) return <View key={`${turn}${s.along}`} style={[styles.dot, at, { width: r * 2, height: r * 2, borderRadius: r }]} />;
          const c = r * 0.16;
          return (
            <Svg key={`${turn}${s.along}`} width={r * 2} height={r * 2} viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`} style={[styles.star, at]}>
              <Path d={`M0 ${-r}Q${c} ${-c} ${r} 0Q${c} ${c} 0 ${r}Q${-c} ${c} ${-r} 0Q${-c} ${-c} 0 ${-r}Z`} fill={colors.cream} />
            </Svg>
          );
        }),
      )}
    </Animated.View>
  );
}

function Comet({ side, from, secs, tail, r, still }: (typeof COMETS)[number] & { still: boolean }) {
  const t = useLoop(secs, still);
  const style = useAnimatedStyle(() => {
    const d = (((from + t.value) % 1) - 0.5) * SPAN;
    return { transform: [{ translateX: DX * d + DY * side }, { translateY: DY * d - DX * side }, { rotate: `${FALL_DEG}deg` }] };
  });
  const pad = r * 1.3;
  const id = `tail${side}`;
  return (
    // Turns about the star, which sits at the left end of its own tail.
    <Animated.View style={[styles.star, { left: -pad, top: -pad, transformOrigin: [pad, pad, 0] }, style]}>
      <Svg width={tail + pad} height={pad * 2} viewBox={`${-pad} ${-pad} ${tail + pad} ${pad * 2}`}>
        <Defs>
          <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={tail} y2="0">
            <Stop offset="0" stopColor={colors.comet} stopOpacity="0.85" />
            <Stop offset="1" stopColor={colors.comet} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Path d={`M0 ${-r * 0.55}L${tail} 0L0 ${r * 0.55}Z`} fill={`url(#${id})`} />
        <Path d={fivePoints(r)} fill={colors.cream} stroke={colors.cream} strokeWidth={r * 0.35} strokeLinejoin="round" rotation={20} />
      </Svg>
    </Animated.View>
  );
}

function Supermom({ out, still }: { out: SharedValue<number>; still: boolean }) {
  const t = useLoop(4, still);
  const come = useSharedValue(still ? 1 : 0);
  const style = useAnimatedStyle(() => {
    const w = 2 * Math.PI * t.value;
    const way = (come.value - 1) * 420 + out.value * 700;
    return {
      transform: [
        { translateX: way * Math.cos(CLIMB) + 4 * Math.cos(w) },
        { translateY: -way * Math.sin(CLIMB) + 9 * Math.sin(w) },
        { rotate: `${2.2 * Math.sin(w + 0.9)}deg` },
      ],
    };
  });
  return (
    <Animated.View style={[styles.mom, style]}>
      <Image
        source={flying}
        autoplay={!still}
        contentFit="contain"
        style={{ width: ART, height: ART }}
        onLoad={() => {
          if (!still) come.value = withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) });
        }}
      />
    </Animated.View>
  );
}

/** Whether what's behind has settled: the dashboard has everything it shows, or there is another page to see. */
function useArrived() {
  const { status, profile, profileError, needsOnboarding } = useSession();
  const book = useRecipeBook();
  const goals = useGoals();
  const reminders = useReminders();
  const today = useLoadedDays()[useToday()];
  if (status !== 'signedIn') return false;
  if (profileError || needsOnboarding) return true;
  const settled = (s: string | undefined) => !!s && s !== 'idle' && s !== 'loading';
  return !!profile && [book.status, goals.status, reminders.status, today?.status].every(settled);
}

function Flight() {
  const arrived = useArrived();
  const still = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const [seen, setSeen] = useState(false);
  const [late, setLate] = useState(false);
  const leaving = (arrived && seen) || late;
  const out = useSharedValue(0);
  const fade = useSharedValue(1);

  useEffect(() => {
    const a = setTimeout(() => setSeen(true), LEAST_MS);
    const b = setTimeout(() => setLate(true), MOST_MS);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  useEffect(() => {
    if (!leaving) return;
    if (!still) out.value = withTiming(1, { duration: LEAVE_MS, easing: Easing.in(Easing.cubic) });
    fade.value = withDelay(still ? 0 : LEAVE_MS / 2, withTiming(0, { duration: 350 }));
    const done = setTimeout(() => setArriving(false), LEAVE_MS + 100);
    return () => clearTimeout(done);
  }, [leaving, still, out, fade]);

  const page = useAnimatedStyle(() => ({ opacity: fade.value }));
  return (
    <Animated.View style={[styles.page, page]} accessibilityViewIsModal>
      <StatusBar style={leaving ? 'dark' : 'light'} />
      <View
        style={[styles.sky, { transform: [{ scale: Math.max(1, width / 390, height / 900) }] }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <Drift stars={DOTS[0]} secs={16} twinkle={0} still={still} dots />
        <Drift stars={DOTS[1]} secs={16} twinkle={0.5} still={still} dots />
        <Drift stars={SPARKS} secs={4} twinkle={0.25} still={still} />
        {COMETS.map((c) => (
          <Comet key={c.side} {...c} still={still} />
        ))}
        <Supermom out={out} still={still} />
        {NEAR.map((c) => (
          <Comet key={c.side} {...c} still={still} />
        ))}
      </View>
      {!leaving && (
        <Text color="cream" align="center" accessibilityLiveRegion="polite" style={[styles.say, { bottom: height * 0.15 }]}>
          Signing you in…
        </Text>
      )}
    </Animated.View>
  );
}

/** After Google: Supermom flies through falling stars over the app until the dashboard behind has loaded. */
export function FlyingScreen() {
  return useArriving() ? <Flight /> : null;
}

const styles = StyleSheet.create({
  page: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden', backgroundColor: colors.burgundy },
  sky: { position: 'absolute', left: '50%', top: '50%', width: 0, height: 0 }, // everything is placed from the middle
  middle: { position: 'absolute', left: 0, top: 0, width: 1, height: 1 },
  dot: { position: 'absolute', backgroundColor: colors.cream },
  star: { position: 'absolute' },
  mom: { position: 'absolute', left: -169, top: -182, width: ART, height: ART },
  say: { position: 'absolute', left: 0, right: 0, fontSize: 17, lineHeight: 24 },
});
