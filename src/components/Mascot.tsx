import { Image } from "expo-image";
import { useEffect } from "react";
import { View } from "react-native";
import Svg, { Ellipse, Path } from "react-native-svg";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { colors } from "@/theme/tokens";

/**
 * The apron mascot, "Supermom". Poses from the plan: waving, stirring (animated), heart glow, pointing, avatar.
 * Done so far: the base pose and "waving" (her left tie raised, the viewer's right, swaying continuously). Other poses
 * fall back to the base image until they are drawn, so screens can already ask for the right pose.
 */
export type MascotPose =
  "default" | "waving" | "stirring" | "heart" | "pointing";

const base = require("@/assets/images/mascot.png");
const wave = {
  body: require("@/assets/images/mascot-wave-body.png"),
  arm: require("@/assets/images/mascot-wave-arm.png"),
};

// The two wave layers share the base image's 605×706 canvas. The arm pivots at the shoulder (450, 345).
const SHOULDER = "74.4% 48.9%";
const sit = require("@/assets/images/mascot-sit-body.png"); // the wave body without her hanging right tie
const SWING_MS = 900; // one slow swing, one way
const SWING_DEG = 6; // small arc, so it reads as a wave without pulling the eye

/** A slow, continuous back-and-forth sway of the raised arm. Holds still when the OS asks for less motion. */
function WavingMascot({ size }: { size: number }) {
  const reduceMotion = useReducedMotion();
  const angle = useSharedValue(SWING_DEG);

  useEffect(() => {
    if (reduceMotion) {
      angle.value = 0;
      return;
    }
    angle.value = withRepeat(
      withTiming(-SWING_DEG, {
        duration: SWING_MS,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true, // back and forth
    );
  }, [reduceMotion, angle]);

  const armStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${angle.value}deg` }],
  }));
  const layer = { position: "absolute" as const, width: size, height: size };

  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityLabel="Supermom mascot, waving"
    >
      {/* arm first: it sits behind the apron, like the other tie */}
      <Animated.View style={[layer, { transformOrigin: SHOULDER }, armStyle]}>
        <Image source={wave.arm} style={layer} contentFit="contain" />
      </Animated.View>
      <Image source={wave.body} style={layer} contentFit="contain" />
    </View>
  );
}

// Sitting: canvas units (the images' 605×706). The apron's hem is at y≈698, which sits on the bench.
const CANVAS_W = 605;
const CANVAS_H = 706;
const HEM = 698;
const LEG = 150; // how far the legs hang below the hem
const ARM_OUT = 80; // her propped hand lands this far left of the image, so the arm clears the apron's sloped side
const TIE = "#8A1C3B";
const SHOE = colors.maroonInk;
const KICK_MS = 1300; // one leg swing, one way
const KICK = 0.7; // shortest a leg gets (swung towards you or away), as a share of its length

/**
 * Supermom sitting on an edge like a bench (Home's Ask box): her right hand propped on the edge, waving with her
 * left, legs hanging over the front and swinging gently, out of step. A leg swinging towards or away from you looks
 * shorter, so the swing is a slow stretch of each leg from the hip. Place it so `hemY(size)` lands on the edge.
 * Holds still when the OS asks for less motion.
 */
export function SittingMascot({ size }: { size: number }) {
  const reduceMotion = useReducedMotion();
  const angle = useSharedValue(SWING_DEG);
  const kick = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      angle.value = 0;
      kick.value = 0.5;
      return;
    }
    angle.value = withRepeat(
      withTiming(-SWING_DEG, {
        duration: SWING_MS,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true,
    );
    kick.value = withRepeat(
      withTiming(1, { duration: KICK_MS, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
  }, [reduceMotion, angle, kick]);

  const armStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${angle.value}deg` }],
  }));
  const leftLeg = useAnimatedStyle(() => ({
    transform: [{ scaleY: 1 - (1 - KICK) * kick.value }],
  }));
  const rightLeg = useAnimatedStyle(() => ({
    transform: [{ scaleY: KICK + (1 - KICK) * kick.value }],
  }));

  const k = size / CANVAS_W;
  const h = CANVAS_H * k;
  const layer = { position: "absolute" as const, width: size, height: h };
  const leg = (x: number, style: object) => (
    <Animated.View
      style={[
        {
          position: "absolute",
          left: (x - 40) * k,
          top: (HEM - 6) * k,
          width: 80 * k,
          height: LEG * k,
        },
        { transformOrigin: "top" },
        style,
      ]}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 80 ${LEG}`}>
        <Path
          d={`M40 4 L40 ${LEG - 26}`}
          stroke={TIE}
          strokeWidth={22}
          strokeLinecap="round"
        />
        <Ellipse cx={48} cy={LEG - 16} rx={28} ry={15} fill={SHOE} />
      </Svg>
    </Animated.View>
  );

  return (
    <View
      style={{ width: size, height: (HEM + LEG) * k }}
      accessible
      accessibilityLabel="Supermom sitting on the box, waving"
    >
      {leg(250, leftLeg)}
      {leg(355, rightLeg)}
      {/* her left arm (your right), waving; behind the apron like the other tie */}
      <Animated.View style={[layer, { transformOrigin: SHOULDER }, armStyle]}>
        <Image source={wave.arm} style={layer} contentFit="contain" />
      </Animated.View>
      <Image source={sit} style={layer} contentFit="contain" />
      {/* her right arm (your left), in front of the apron so it starts visibly at her shoulder; very slightly curved
          inwards, hand planted on the edge */}
      <Svg
        style={{
          position: "absolute",
          left: -ARM_OUT * k,
          width: (CANVAS_W + ARM_OUT) * k,
          height: h,
        }}
        viewBox={`${-ARM_OUT} 0 ${CANVAS_W + ARM_OUT} ${CANVAS_H}`}
      >
        <Path
          d="M138 348 Q 60 540 -45 690"
          stroke={TIE}
          strokeWidth={24}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
    </View>
  );
}

/** Where the apron's hem is from the top of SittingMascot: put this on the edge she sits on. */
export const hemY = (size: number) => (HEM * size) / CANVAS_W;

export function Mascot({
  size = 96,
  pose = "default",
  avatar = false,
}: {
  size?: number;
  pose?: MascotPose;
  avatar?: boolean;
}) {
  if (avatar) {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: colors.cream,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Image
          source={base}
          style={{ width: size * 0.72, height: size * 0.72 }}
          contentFit="contain"
        />
      </View>
    );
  }
  if (pose === "waving") return <WavingMascot size={size} />;
  return (
    <Image
      source={base}
      style={{ width: size, height: size }}
      contentFit="contain"
      accessibilityLabel="Supermom mascot"
    />
  );
}
