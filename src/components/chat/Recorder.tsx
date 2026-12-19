import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { Pause, Play, SendHorizontal, Square, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { RoundButton, Text, toast } from '@/components/ui';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

import { VoiceNote, Waveform, mmss, toLevel } from './VoiceNote';

export type Recording = { uri: string; ms: number; levels: number[] };
/** What the recorder is doing, for a page that shows it large. */
export type RecorderState = { ms: number; on: boolean; done: boolean };

const MAX_MS = 5 * 60 * 1000;
const PRESET = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };
/** Always says playsInSilentMode: left out, it counts as off, and play does nothing while the phone is on silent or vibrate. */
const audioMode = (allowsRecording: boolean) => ({ allowsRecording, playsInSilentMode: true });
/**
 * During a phone call Android gives the microphone to the call and the recording is pure silence, with no error. Even a
 * quiet room is louder than this reading. No reading at all (the meter starts a moment later) says nothing either way.
 */
const isSound = (db: number | undefined) => db != null && db > -160;
const QUIET_TICKS = 20; // two seconds
const CANT_HEAR = 'I can’t hear anything. If you’re on a call, end it, then record again.';

/**
 * WhatsApp's recorder, in place of the composer. It starts recording as soon as it mounts (the user just tapped the mic):
 * red dot, timer, live waveform and pause in a pill, with delete and stop either side. Stop gives a preview to play back, delete or send.
 */
export function VoiceRecorder({
  onSend,
  onCancel,
  onState,
  maxMs = MAX_MS,
  slim,
}: {
  onSend: (r: Recording) => void;
  onCancel: () => void;
  onState?: (s: RecorderState) => void;
  /** Stops by itself after this long. */
  maxMs?: number;
  /** Lower, for the tab pages' bar. */
  slim?: boolean;
}) {
  const recorder = useAudioRecorder(PRESET);
  const st = useAudioRecorderState(recorder, 100);
  const [levels, setLevels] = useState<number[]>([]); // for drawing
  const taken = useRef<number[]>([]); // the same levels, for the finished take
  const [take, setTake] = useState<Recording | null>(null);
  const [paused, setPaused] = useState(false);
  const blink = useState(() => new Animated.Value(1))[0];
  const started = useRef(false);
  const quiet = useRef(0); // readings in a row with no sound at all
  const silent = useRef(0); // silent readings in all
  const heard = useRef(false);
  const still = useReducedMotion();

  useEffect(() => {
    let alive = true;
    void (async () => {
      const perm = await requestRecordingPermissionsAsync();
      if (!alive) return;
      if (!perm.granted) {
        toast({ kind: 'error', message: 'Allow the microphone to send a voice note.' });
        onCancel();
        return;
      }
      await setAudioModeAsync(audioMode(true));
      await recorder.prepareToRecordAsync();
      if (!alive) return;
      recorder.record();
      started.current = true;
    })();
    const a = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.2, duration: 500, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(blink, { toValue: 1, duration: 500, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    a.start();
    return () => {
      alive = false;
      a.stop();
      if (started.current && recorder.isRecording) void recorder.stop().catch(() => {});
      void setAudioModeAsync(audioMode(false)).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each reading holds the sound since the last one, whoever took it, so this hook's readings count as well.
  useEffect(() => {
    if (!st.isRecording || !isSound(st.metering)) return;
    quiet.current = 0;
    heard.current = true;
  }, [st]);

  // Sample the input level ten times a second for the waveform.
  useEffect(() => {
    const t = setInterval(() => {
      const s = recorder.getStatus();
      if (!s.isRecording) return;
      if (isSound(s.metering)) {
        quiet.current = 0;
        heard.current = true;
      } else if (s.metering != null) {
        silent.current += 1;
        if (++quiet.current === QUIET_TICKS) toast({ kind: 'error', message: CANT_HEAR });
      }
      taken.current.push(toLevel(s.metering));
      setLevels(taken.current.slice(-40));
      if (s.durationMillis >= maxMs) void stop(); // stop only uses the recorder, refs and setters, so this first-render copy is fine
    }, 100);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder]);

  const seconds = Math.floor((take?.ms ?? st.durationMillis) / 1000);
  useEffect(() => {
    onState?.({ ms: seconds * 1000, on: !take && !paused, done: !!take });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, take, paused]);

  async function stop() {
    const ms = recorder.getStatus().durationMillis;
    await recorder.stop();
    await setAudioModeAsync(audioMode(false));
    started.current = false;
    if (!recorder.uri) return onCancel();
    if (ms < 1000) {
      toast('That was too short. Try again and speak a little longer.');
      return onCancel();
    }
    if (!heard.current && silent.current > 0) {
      toast({ kind: 'error', message: CANT_HEAR });
      return onCancel();
    }
    setTake({ uri: recorder.uri, ms, levels: [...taken.current] });
  }

  const togglePause = () => {
    if (paused) recorder.record();
    else recorder.pause();
    setPaused(!paused);
  };

  if (take) {
    return (
      <View style={[styles.bar, slim && { minHeight: 48 }]}>
        <RoundButton icon={Trash2} tone="plain" color={colors.muted} label="Delete voice note" onPress={onCancel} />
        <View style={[styles.pill, styles.preview, slim && { minHeight: 44 }]}>
          <VoiceNote uri={take.uri} ms={take.ms} levels={take.levels} badge={false} fill />
        </View>
        <SolidButton slim={slim} label="Send voice note" onPress={() => onSend(take)}>
          <SendHorizontal size={22} strokeWidth={ICON_STROKE} color={colors.white} />
        </SolidButton>
      </View>
    );
  }

  return (
    <View style={[styles.bar, slim && { minHeight: 48 }]}>
      <RoundButton icon={Trash2} tone="plain" color={colors.muted} label="Delete recording" onPress={onCancel} />
      <View style={[styles.pill, slim && { minHeight: 44 }]}>
        <Animated.View style={[styles.redDot, { opacity: paused || still ? 1 : blink }]} />
        <Text variant="bodyStrong" style={styles.time} accessibilityLabel={`Recorded ${mmss(st.durationMillis)}`}>
          {mmss(st.durationMillis)}
        </Text>
        <View style={styles.wave}>
          <Waveform levels={levels} progress={1} height={24} color={colors.muted} />
        </View>
        <RoundButton
          icon={paused ? Play : Pause}
          tone="plain"
          color={colors.heart}
          fill={paused ? colors.heart : undefined}
          label={paused ? 'Resume recording' : 'Pause recording'}
          onPress={togglePause}
        />
      </View>
      <SolidButton slim={slim} label="Stop recording" onPress={() => void stop()}>
        <Square size={18} color={colors.white} fill={colors.white} />
      </SolidButton>
    </View>
  );
}

function SolidButton({ slim, label, onPress, children }: { slim?: boolean; label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={4} onPress={onPress} style={[styles.send, slim && { width: 40, height: 40 }]}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 59 },
  pill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 50,
    paddingLeft: 14,
    paddingRight: 2,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.outline,
    backgroundColor: colors.white,
  },
  preview: { paddingRight: 14, overflow: 'hidden' },
  redDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.alert },
  time: { minWidth: 34 },
  wave: { flex: 1, overflow: 'hidden', alignItems: 'flex-end' },
  send: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.maroon, alignItems: 'center', justifyContent: 'center' },
});
