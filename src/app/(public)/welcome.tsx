import { signInWithRedirect } from "aws-amplify/auth";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Mail } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GoogleLogo } from "@/components/GoogleLogo";
import { Dish } from "@/components/recipes/Dish";
import { Apron, Button, ClothArch, Link, Text, toast } from "@/components/ui";
import { setArriving } from "@/lib/arrival";
import { authErrorMessage } from "@/lib/auth-errors";
import { PLATES } from "@/lib/sample-photos";
import { colors, radii, spacing } from "@/theme/tokens";

function GoogleButton({
  onPress,
  loading,
}: {
  onPress: () => void;
  loading: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.google,
        (pressed || loading) && { backgroundColor: colors.cream2 },
      ]}
    >
      <GoogleLogo size={20} />
      <Text variant="bodyStrong" color="maroon">
        {loading ? "Opening Google…" : "Continue with Google"}
      </Text>
    </Pressable>
  );
}

const MAT = 290; // radius of the round mat
const OVER = 34; // how far every bowl hangs over the mat's edge
const TABLE = 270;
const TUCKED = 78; // how much of the table goes behind the buttons' panel
const NEEDS = 450; // the height the brand and the visible table are drawn for

/** A bowl on the mat's edge, `angle` degrees round from the top: its middle, from the top of the table. */
const onEdge = (source: number, size: number, angle: number) => {
  const out = MAT + OVER - size / 2;
  const a = (angle * Math.PI) / 180;
  return {
    source,
    size,
    x: out * Math.sin(a),
    y: OVER + MAT - out * Math.cos(a),
  };
};
const BOWLS = [
  onEdge(PLATES.poha, 142, -47),
  onEdge(PLATES.halwa, 142, 47),
  onEdge(PLATES.rajma, 196, 0),
];

/** First screen for signed-out users: email, or Google in two taps. */
export default function WelcomeScreen() {
  const [googleLoading, setGoogleLoading] = useState(false);

  async function google() {
    setGoogleLoading(true);
    try {
      await signInWithRedirect({ provider: "Google" });
      // On success the Hub 'signInWithRedirect' event moves the user on (see SessionProvider).
    } catch (err) {
      setArriving(false);
      const name = (err as { name?: string }).name;
      if (name !== "UserCancelledException")
        toast({ message: authErrorMessage(err), kind: "error" });
    } finally {
      setGoogleLoading(false);
    }
  }

  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [room, setRoom] = useState(0);
  const k = Math.min(1.16, (room || NEEDS) / NEEDS);
  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      {/* Whatever height the buttons leave: the brand and the table shrink or grow to fit it, so nothing scrolls. */}
      <View
        style={[styles.upper, !room && { opacity: 0 }]}
        onLayout={(e) => setRoom(e.nativeEvent.layout.height)}
      >
        <View style={[styles.brand, { gap: 14 * k }]}>
          <Apron width={84 * k} tilt />
          <Image
            source={require("@/assets/images/wordmark.png")}
            accessibilityLabel="Supermom"
            style={{ width: 196 * k, height: 38 * k }}
            contentFit="contain"
          />
          <Text
            color="burgundy"
            align="center"
            maxFontSizeMultiplier={1.2}
            style={styles.tagline}
          >
            make yourself at home
          </Text>
        </View>
        <View
          style={{ height: TABLE * k, marginBottom: -TUCKED * k }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={[styles.mat, { top: OVER * k }]}>
            <ClothArch width={width} radius={MAT * k} />
          </View>
          {BOWLS.map((b) => (
            <Dish
              key={b.x}
              title=""
              source={b.source}
              size={b.size * k}
              shadow={b.x ? undefined : "feature"}
              style={[
                styles.plate,
                {
                  left: width / 2 + (b.x - b.size / 2) * k,
                  top: (b.y - b.size / 2) * k,
                },
              ]}
            />
          ))}
        </View>
      </View>
      <View style={[styles.actions, { paddingBottom: 12 + insets.bottom }]}>
        <Button
          title="Get started with email"
          icon={Mail}
          fullWidth
          onPress={() =>
            router.push({ pathname: "/email", params: { mode: "signup" } })
          }
        />
        <GoogleButton onPress={google} loading={googleLoading} />
        <Link
          title="I already have an account"
          onPress={() =>
            router.push({ pathname: "/email", params: { mode: "signin" } })
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, overflow: "hidden", backgroundColor: colors.background },
  upper: { flex: 1 },
  brand: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 14,
  },
  tagline: { fontSize: 18, lineHeight: 24 },
  mat: { position: "absolute", left: 0, right: 0, bottom: 0 },
  plate: { position: "absolute", transform: [{ rotate: "-20deg" }] },
  actions: {
    marginTop: -14,
    gap: 8,
    paddingTop: 18,
    paddingHorizontal: spacing.gutter,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    backgroundColor: colors.background,
  },
  google: {
    minHeight: 52,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.outline,
    backgroundColor: colors.background,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
});
