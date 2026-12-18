import { Link, router } from "expo-router";
import { User } from "lucide-react-native";
import { Pressable, StyleSheet } from "react-native";

import { AddRecipeCard } from "@/components/AddRecipeCard";
import { AskBox } from "@/components/AskBox";
import { RingsCard } from "@/components/meals/RingsCard";
import { Screen } from "@/components/Screen";
import { ICON_STROKE } from "@/components/TabBar";
import { WinterCard } from "@/components/WinterCard";
import { EmptyState } from "@/components/ui";
import { useGoals, useToday } from "@/lib/goals";
import { dayNutrients, useMealDay } from "@/lib/meals";
import { useSession } from "@/providers/SessionProvider";
import { colors } from "@/theme/tokens";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Home: the Ask bar, a card with the four ways to add a recipe, today's rings, Winter Kitchen. */
export default function HomeScreen() {
  const { profile } = useSession();
  const day = useMealDay(useToday());
  const { items: goals } = useGoals();
  const first = profile?.displayName?.split(" ")[0];
  const today = new Date().toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return (
    <Screen
      compactTitle
      title={first ? `${greeting()}, ${first}` : greeting()}
      subtitle={today}
      right={
        <Link href="/settings" asChild>
          <Pressable
            accessibilityLabel="Profile and settings"
            hitSlop={6}
            style={({ pressed }) => [
              styles.avatar,
              pressed && { backgroundColor: colors.cream2 },
            ]}
          >
            <User size={22} strokeWidth={ICON_STROKE} color={colors.maroon} />
          </Pressable>
        </Link>
      }
    >
      <AskBox />

      <AddRecipeCard />

      <RingsCard
        title="Today"
        nutrients={dayNutrients(day?.logs)}
        goals={goals}
        onPress={() => router.navigate("/log")}
      />

      <WinterCard />

      <EmptyState
        title="Let's fill your recipe book"
        message="Type it, say it, snap mom's handwritten recipe or share a YouTube link. It all ends up here."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
});
