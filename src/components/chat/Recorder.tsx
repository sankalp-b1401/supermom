import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { Pause, Play, SendHorizontal, Square, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { Text, toast } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

import { VoiceNote, Waveform, mmss, toLevel } from './VoiceNote';

export type Recording = { uri: string; ms: number; levels: number[] };

const MAX_MS = 5 * 60 * 1000;
const PRESET = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

/**
 * WhatsApp's recorder, in the composer. It starts recording as soon as it mounts (the user just tapped the mic):
 * red dot, timer, live waveform, delete and stop. Stop gives a preview to play back, delete or send.
 */
export function VoiceRecorder({ onSend, onCancel }: { onSend: (r: Recording) => void; onCancel: () => void }) {
  const recorder = useAudioRecorder(PRESET);
  const st = useAudioRecorderState(recorder, 100);
  const [levels, setLevels] = useState<number[]>([]); // for drawing
  const taken = useRef<number[]>([]); // the same levels, for the finished take
  const [take, setTake] = useState<Recording | null>(null);
  const [paused, setPaused] = useState(false);
  const blink = useState(() => new Animated.Value(1))[0];
  const started = useRef(false);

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
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!alive) return;
      recorder.record();
      started.current = true;
    })();
    const a = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.2, duration: 500, useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 500, useNativeDriver: true }),
      ]),
    );
    a.start();
    return () => {
      alive = false;
      a.stop();
      if (started.current && recorder.isRecording) void recorder.stop().catch(() => {});
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sample the input level ten times a second for the waveform.
  useEffect(() => {
    const t = setInterval(() => {
      const s = recorder.getStatus();
      if (!s.isRecording) return;
      taken.current.push(toLevel(s.metering));
      setLevels(taken.current.slice(-40));
      if (s.durationMillis >= MAX_MS) void stop(); // stop only uses the recorder, refs and setters, so this first-render copy is fine
    }, 100);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder]);

  async function stop() {
    const ms = recorder.getStatus().durationMillis;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    started.current = false;
    if (!recorder.uri) return onCancel();
    if (ms < 1000) {
      toast('That was too short. Try again and speak a little longer.');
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
      <View style={styles.bar}>
        <IconBtn label="Delete voice note" onPress={onCancel}>
          <Trash2 size={22} color={colors.muted} />
        </IconBtn>
        <View style={styles.previewPill}>
          <VoiceNote uri={take.uri} ms={take.ms} levels={take.levels} badge={false} fill />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Send voice note" onPress={() => onSend(take)} style={styles.send}>
          <SendHorizontal size={22} color={colors.white} />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.bar}>
      <IconBtn label="Delete recording" onPress={onCancel}>
        <Trash2 size={22} color={colors.muted} />
      </IconBtn>
      <View style={styles.recPill}>
        <Animated.View style={[styles.redDot, { opacity: paused ? 1 : blink }]} />
        <Text variant="bodyStrong" style={{ minWidth: 40 }}>
          {mmss(st.durationMillis)}
        </Text>
        <View style={{ flex: 1, overflow: 'hidden', alignItems: 'flex-end' }}>
          <Waveform levels={levels} progress={1} height={24} color={colors.muted} />
        </View>
        <IconBtn label={paused ? 'Resume recording' : 'Pause recording'} onPress={togglePause}>
          {paused ? <Play size={20} color={colors.heart} fill={colors.heart} /> : <Pause size={20} color={colors.heart} />}
        </IconBtn>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Stop recording" onPress={() => void stop()} style={styles.send}>
        <Square size={18} color={colors.white} fill={colors.white} />
      </Pressable>
    </View>
  );
}

function IconBtn({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress} style={styles.iconBtn}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  iconBtn: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
  recPill: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  previewPill: {
    flex: 1,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  redDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#E53935' },
  send: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.maroon,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
