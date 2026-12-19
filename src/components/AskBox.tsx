import { router } from 'expo-router';
import { ArrowUp, Mic } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { VoiceRecorder } from '@/components/chat/Recorder';
import { SittingMascot, hemY } from '@/components/SittingMascot';
import { RoundButton, Text } from '@/components/ui';
import { voiceParam } from '@/lib/agent';
import { colors } from '@/theme/tokens';

const MASCOT = 36; // her width

/** The rounded bar that Ask, the chat and the meal entry are typed in. */
export function ComposerBar({
  children,
  mascot,
  grows,
  recording,
  slim,
}: {
  children: ReactNode;
  mascot?: boolean;
  /** Holds a box that gets taller: the buttons stay at the bottom. */
  grows?: boolean;
  /** Holds the voice recorder, at the same height as before it. */
  recording?: boolean;
  /** Lower, for the tab pages. */
  slim?: boolean;
}) {
  return (
    <View style={mascot && { paddingTop: hemY(MASCOT) }}>
      <View style={[styles.bar, slim && styles.slim, grows && { alignItems: 'flex-end' }, recording && styles.recorder]}>{children}</View>
      {/* after the bar, so her legs hang over its front */}
      {mascot && (
        <View style={styles.mascot} pointerEvents="none">
          <SittingMascot size={MASCOT} />
        </View>
      )}
    </View>
  );
}

/** The solid round button at the end of a composer. */
export function ComposerAction({
  icon: Icon,
  label,
  onPress,
  disabled,
  slim,
}: {
  icon: typeof ArrowUp;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  slim?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.action, slim && styles.slimAction, (pressed || disabled) && { opacity: disabled ? 0.45 : 0.8 }]}>
      <Icon size={20} strokeWidth={2} color={colors.white} />
    </Pressable>
  );
}

/**
 * Home's and Ask's way into a chat, with Supermom sitting on its edge. Tapping opens a new chat ready to type; the mic
 * records a voice note right here, then opens a new chat that sends it.
 */
export function AskBox({ placeholder = 'Ask about dinner…' }: { placeholder?: string }) {
  const [recording, setRecording] = useState(false);
  const open = () => router.push({ pathname: '/chat/[id]', params: { id: 'new', focus: '1' } });
  if (recording)
    return (
      // In the white bar, as tall as with her on it, so the page doesn't move and shows through nowhere.
      <View style={[styles.bar, styles.slim, styles.recording]}>
        <VoiceRecorder
          slim
          onSend={(r) => {
            setRecording(false);
            router.push({ pathname: '/chat/[id]', params: { id: 'new', voice: voiceParam(r) } });
          }}
          onCancel={() => setRecording(false)}
        />
      </View>
    );
  return (
    <ComposerBar mascot slim>
          <Pressable accessibilityRole="button" accessibilityLabel="Ask Supermom" onPress={open} style={styles.field}>
            <Text color="muted" numberOfLines={1}>
              {placeholder}
            </Text>
          </Pressable>
          <RoundButton icon={Mic} tone="plain" label="Ask with a voice note" onPress={() => setRecording(true)} />
          <ComposerAction slim icon={ArrowUp} label="Open a new chat" onPress={open} />
    </ComposerBar>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 59,
    borderRadius: 34,
    borderWidth: 1,
    borderColor: colors.barLine,
    backgroundColor: colors.white,
    padding: 7,
    gap: 2,
    ...({ boxShadow: '0 4px 18px rgba(96, 19, 41, 0.05)' } as object),
  },
  slim: { minHeight: 50, paddingVertical: 2 },
  recorder: { paddingVertical: 0, paddingHorizontal: 5 },
  recording: { marginTop: hemY(MASCOT), paddingVertical: 0, paddingHorizontal: 5 },
  mascot: { position: 'absolute', left: 24, top: 0 },
  field: { flex: 1, minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  action: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.maroon, alignItems: 'center', justifyContent: 'center', marginRight: 1 },
  slimAction: { width: 36, height: 36, borderRadius: 18, marginRight: -1 },
});
