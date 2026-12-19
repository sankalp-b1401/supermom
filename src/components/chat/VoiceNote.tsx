import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Mic, Pause, Play } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text, toast } from '@/components/ui';
import { colors, ICON_STROKE, spacing } from '@/theme/tokens';

const BARS = 32;

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Recorder metering (dB, about -60 quiet … 0 loud) → a 0…1 level. */
export const toLevel = (db: number | undefined) => (db == null ? 0 : Math.min(1, Math.max(0, (db + 60) / 60)));

/** Squeeze any number of levels into `n` bars (max of each slice), with a little floor so silence still shows. */
export function resample(levels: number[], n = BARS) {
  if (!levels.length) return Array.from({ length: n }, (_, i) => 0.15 + 0.1 * Math.abs(Math.sin(i * 1.7)));
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i * levels.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / n));
    return Math.max(0.12, ...levels.slice(a, b));
  });
}

export function Waveform({ levels, progress = 0, height = 26, color = colors.maroon, rest = '#C8B2A8' }: {
  levels: number[];
  progress?: number;
  height?: number;
  color?: string;
  rest?: string;
}) {
  const bars = resample(levels);
  return (
    <View style={[styles.wave, { height }]}>
      {bars.map((v, i) => (
        <View
          key={i}
          style={[
            styles.bar,
            { height: Math.max(3, v * height), backgroundColor: i / bars.length < progress ? color : rest },
          ]}
        />
      ))}
    </View>
  );
}

/** A WhatsApp-style voice note: play/pause, waveform with progress, time, and a mic badge. */
export function VoiceNote({ uri, ms, levels, badge = true, fill, dark }: {
  uri: string;
  ms: number;
  levels: number[];
  badge?: boolean;
  fill?: boolean;
  /** On the user's burgundy bubble. */
  dark?: boolean;
}) {
  const player = useAudioPlayer({ uri });
  const st = useAudioPlayerStatus(player);
  const tint = dark ? colors.white : colors.maroon;
  const progress = st.duration ? st.currentTime / st.duration : 0;

  useEffect(() => {
    if (st.didJustFinish) {
      player.pause();
      void player.seekTo(0);
    }
  }, [st.didJustFinish, player]);

  // The system refuses to play during a phone call, without an error: say so when a loaded note hasn't started.
  const check = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(check.current), []);
  useEffect(() => {
    if (st.playing) clearTimeout(check.current);
  }, [st.playing]);

  const toggle = () => {
    clearTimeout(check.current);
    if (st.playing) return player.pause();
    player.play();
    check.current = setTimeout(() => {
      if (player.isLoaded && !player.playing)
        toast({ kind: 'error', message: 'Can’t play this right now. If you’re on a call, try again when it ends.' });
    }, 700);
  };

  return (
    <View style={[styles.note, fill && { width: undefined, flex: 1 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={st.playing ? 'Pause' : 'Play'} hitSlop={8} onPress={toggle}>
        {st.playing ? (
          <Pause size={22} strokeWidth={ICON_STROKE} color={tint} fill={tint} />
        ) : (
          <Play size={22} strokeWidth={ICON_STROKE} color={tint} fill={tint} />
        )}
      </Pressable>
      <View style={dark ? styles.line : { flex: 1, gap: 2 }}>
        <Waveform levels={levels} progress={progress} color={dark ? colors.white : colors.orange} rest={dark ? '#C58A9B' : undefined} />
        <Text variant="caption" color={dark ? 'cream' : 'muted'}>
          {mmss(st.playing || st.currentTime > 0 ? st.currentTime * 1000 : ms)}
        </Text>
      </View>
      {badge && (
        <View style={styles.badge}>
          <Mic size={20} strokeWidth={ICON_STROKE} color={colors.white} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, width: 250, paddingTop: 2 },
  line: { flex: 1, flexDirection: 'row-reverse', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.sm },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  bar: { width: 3, borderRadius: 2 },
  badge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
