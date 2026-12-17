import { Link } from "expo-router";
import { User } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { AddRecipeCard } from "@/components/AddRecipeCard";
import { AskBox } from "@/components/AskBox";
import { Mascot } from "@/components/Mascot";
import { Screen } from "@/components/Screen";
import { ICON_STROKE } from "@/components/TabBar";
import { Button, Card, EmptyState, ProgressRing, Text } from "@/components/ui";
import { useSession } from "@/providers/SessionProvider";
import { colors, spacing } from "@/theme/tokens";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Home: the Ask bar, a card with the four ways to add a recipe, today's rings, Winter Kitchen. Numbers are placeholders until meal logging (F6). */
export default function HomeScreen() {
  const { profile } = useSession();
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

      <Card flat>
        <View style={styles.rowBetween}>
          <Text variant="heading">Today</Text>
          <Text variant="small" color="muted">
            0 / 1,900 kcal
          </Text>
        </View>
        <View style={[styles.rowBetween, { marginTop: spacing.md }]}>
          <ProgressRing progress={0} label="Protein" sublabel="0/60 g" />
          <ProgressRing
            progress={0}
            color="maroon"
            label="Carbs"
            sublabel="0%"
          />
          <ProgressRing progress={0} color="heart" label="Fat" sublabel="0%" />
          <ProgressRing progress={0} color="ok" label="Fruit" sublabel="0/3" />
        </View>
      </Card>

      <Card flat tone="cream" style={styles.winter}>
        <Mascot size={44} avatar />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Winter Kitchen ❄️</Text>
          <Text variant="small" color="muted">
            Sarson is in season this week. Miss home food? Ask me for a Sunday
            saag.
          </Text>
        </View>
        <Button title="Ask" size="sm" onPress={() => {}} />
      </Card>

      <EmptyState
        title="Let's fill your recipe book"
        message="Type it, say it, snap mom's handwritten recipe or share a YouTube link. It all ends up here."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  winter: { flexDirection: "row", alignItems: "center", gap: spacing.md },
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
