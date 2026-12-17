import { router } from "expo-router";
import { ArrowUp, Mic } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";

import { VoiceRecorder } from "@/components/chat/Recorder";
import { SittingMascot, hemY } from "@/components/Mascot";
import { Text } from "@/components/ui";
import { voiceParam } from "@/lib/agent";
import { colors, radii, spacing } from "@/theme/tokens";

/** What rotates in the empty bar: "Ask Supermom" first, then sample questions so people see what they can ask. */
const SAMPLES = [
  "Ask Supermom",
  "What can I cook in 20 minutes with what I have?",
  "I'm short on protein today, what should I eat?",
  "Guests are coming at 8. Help me plan a dinner.",
  "Missing mom's food. What's good for Sunday lunch?",
];
const ROTATE_MS = 3200;

function RotatingSample() {
  const [i, setI] = useState(0);
  const [anim] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const t = setInterval(() => {
      Animated.timing(anim, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }).start(() => {
        setI((n) => (n + 1) % SAMPLES.length);
        Animated.timing(anim, {
          toValue: 1,
          duration: 260,
          useNativeDriver: true,
        }).start();
      });
    }, ROTATE_MS);
    return () => clearInterval(t);
  }, [anim]);
  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [8, 0],
  });
  return (
    <Animated.View
      style={[styles.sample, { opacity: anim, transform: [{ translateY }] }]}
      pointerEvents="none"
    >
      <Text color="muted" numberOfLines={1} ellipsizeMode="tail">
        {SAMPLES[i]}
      </Text>
    </Animated.View>
  );
}

const MASCOT = 30; // the sitting mascot's width
const MASCOT_LEFT = 16;

/**
 * Home's Ask bar: a search-bar pill with Supermom sitting on its top edge (legs swinging over the front, waving).
 * Tapping it opens a new chat ready to type (the bar shows "Ask Supermom", then sample questions rotate); the mic
 * records a voice note right here, then opens a new chat that sends it straight away.
 */
export function AskBox() {
  const [recording, setRecording] = useState(false);
  // Tapping the bar (or send) opens a new chat with the keyboard up; the mic records right here.
  const open = () =>
    router.push({ pathname: "/chat/[id]", params: { id: "new", focus: "1" } });

  if (recording) {
    return (
      <View style={[styles.box, styles.recBox, { marginTop: hemY(MASCOT) }]}>
        <VoiceRecorder
          onSend={(r) => {
            setRecording(false);
            router.push({
              pathname: "/chat/[id]",
              params: { id: "new", voice: voiceParam(r) },
            });
          }}
          onCancel={() => setRecording(false)}
        />
      </View>
    );
  }

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ask Supermom"
        onPress={open}
        style={({ pressed }) => [
          styles.box,
          { marginTop: hemY(MASCOT) },
          pressed && { borderColor: colors.maroon },
        ]}
      >
        <View style={styles.area}>
          <RotatingSample />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask with a voice note"
          onPress={() => setRecording(true)}
          hitSlop={6}
          style={({ pressed }) => [
            styles.icon,
            pressed && { backgroundColor: colors.cream },
          ]}
        >
          <Mic size={22} strokeWidth={2} color={colors.ink} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open a new chat"
          onPress={open}
          style={({ pressed }) => [styles.send, pressed && { opacity: 0.8 }]}
        >
          <ArrowUp size={18} strokeWidth={2.5} color={colors.white} />
        </Pressable>
      </Pressable>
      {/* on top of the bar, so her legs hang over its front */}
      <View style={styles.mascot} pointerEvents="none">
        <SittingMascot size={MASCOT} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // A search bar: one row, pill-shaped. The left part is kept clear for the mascot's legs.
  box: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 54,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    // The text starts on the mascot's vertical centre line (her legs end well above it).
    paddingLeft: MASCOT_LEFT + MASCOT / 2,
    paddingRight: spacing.sm,
    gap: spacing.xs,
  },
  recBox: { paddingLeft: spacing.sm, paddingVertical: spacing.xs },
  area: { flex: 1, justifyContent: "center", minHeight: 40 },
  // Cut well short of the bar's width, ending in "…".
  sample: { position: "absolute", left: 0, maxWidth: "92%" },
  mascot: { position: "absolute", left: MASCOT_LEFT, top: 0 },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  send: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.maroonInk,
    alignItems: "center",
    justifyContent: "center",
  },
});
