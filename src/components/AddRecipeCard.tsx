import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Button, Sheet, Text } from "@/components/ui";
import { discardSession, useUnfinishedImports } from "@/lib/import-sessions";
import { isImportMode, type ImportMode } from "@/lib/imports";
import { colors, radii, spacing, type } from "@/theme/tokens";

export type AddOption = {
  key: ImportMode | "FORM";
  title: string;
  hint: string;
  /** Its hand-drawn icon (assets/icons/add-recipe). */
  art: number;
};

/** The four ways to add a recipe, shared by Home and the My recipes "+" sheet. */
export const ADD_OPTIONS: AddOption[] = [
  {
    key: "VOICE",
    title: "Voice",
    hint: "Say it out loud",
    art: require("@/assets/icons/add-recipe/voice.svg"),
  },
  {
    key: "IMAGE",
    title: "Snapshot",
    hint: "Share images of handwritten recipes",
    art: require("@/assets/icons/add-recipe/photo.svg"),
  },
  {
    key: "LINK",
    title: "Link",
    hint: "Share recipe video or blog link",
    art: require("@/assets/icons/add-recipe/link.svg"),
  },
  {
    key: "FORM",
    title: "Form",
    hint: "Fill it in yourself",
    art: require("@/assets/icons/add-recipe/write.svg"),
  },
];

/** Voice, Link and Snapshot open the add-recipe chat; Form opens the recipe form. */
export function openAddOption(key: AddOption["key"]) {
  if (key === "FORM") router.push("/recipe/edit");
  else router.push({ pathname: "/recipe/import", params: { mode: key } });
}

const HOW: Record<ImportMode, string> = {
  VOICE: "by voice",
  LINK: "from a link",
  IMAGE: "from photos",
};

/**
 * Opening a way in, with the unfinished-chat check: a way that has an unfinished add-recipe chat (it shows a red
 * dot, `unfinished[key]`) first asks "continue, or start a new one?" in a bottom sheet. Render `sheet` once.
 */
export function useAddOption() {
  const unfinished = useUnfinishedImports();
  const [asking, setAsking] = useState<ImportMode | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (key: AddOption["key"]) => {
    if (isImportMode(key) && unfinished[key]) setAsking(key);
    else openAddOption(key);
  };
  const close = () => setAsking(null);
  const sheet = (
    <Sheet
      visible={asking != null}
      onClose={close}
      title="Pick up where you left off?"
    >
      <View style={{ gap: spacing.sm }}>
        <Text color="muted">
          You were adding a recipe {asking ? HOW[asking] : ""} and didn&apos;t
          finish.
        </Text>
        <Button
          title="Continue"
          fullWidth
          onPress={() => {
            const mode = asking!;
            close();
            router.push({
              pathname: "/recipe/import",
              params: { mode, resume: "1" },
            });
          }}
        />
        <Button
          title="Start a new one"
          variant="ghost"
          fullWidth
          loading={busy}
          onPress={async () => {
            const mode = asking!;
            setBusy(true);
            await discardSession(mode); // deletes the old draft
            setBusy(false);
            close();
            openAddOption(mode);
          }}
        />
      </View>
    </Sheet>
  );
  return { open, unfinished, sheet };
}

/** The red dot on a button that has an unfinished chat behind it. */
export function UnfinishedDot({ style }: { style?: object }) {
  return <View style={[styles.dot, style]} accessibilityElementsHidden />;
}

/** Home's boxes, in order: name, and a hint for screen readers; the icon comes from ADD_OPTIONS. */
const ACTIONS: { key: AddOption["key"]; label: string; hint: string }[] = [
  { key: "VOICE", label: "Voice", hint: "Say it out loud" },
  { key: "IMAGE", label: "Photo", hint: "Snap a written recipe" },
  { key: "LINK", label: "Link", hint: "YouTube or a blog" },
  { key: "FORM", label: "Write", hint: "Type it yourself" },
];
const artFor = (key: AddOption["key"]) =>
  ADD_OPTIONS.find((o) => o.key === key)!.art;

/**
 * Home's "Add a recipe" section: a serif heading, then four white boxes in equal columns, each with a hand-drawn
 * icon and its name centred in it. Voice, Photo and Link open the add-recipe chat on
 * that step; Write opens the recipe form. A tap shrinks the box slightly. A red dot marks a way with an
 * unfinished chat.
 */
export function AddRecipeCard() {
  const { open, unfinished, sheet } = useAddOption();
  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">
        Add a recipe
      </Text>
      <View style={styles.row}>
        {ACTIONS.map(({ key, label, hint }) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={`Add a recipe: ${label}. ${hint}${
              isImportMode(key) && unfinished[key] ? ". Unfinished" : ""
            }`}
            onPress={() => open(key)}
            style={styles.item}
          >
            {({ pressed }) => (
              <View style={[styles.action, pressed && styles.pressed]}>
                <Image
                  source={artFor(key)}
                  style={styles.icon}
                  contentFit="contain"
                />
                <Text style={styles.label}>{label}</Text>
                {isImportMode(key) && unfinished[key] && (
                  <UnfinishedDot style={styles.boxDot} />
                )}
              </View>
            )}
          </Pressable>
        ))}
      </View>
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  // The standard heading size, in the cookbook serif (Fraunces isn't bundled yet; the system serif stands in).
  heading: { ...type.heading, fontFamily: "serif", color: colors.burgundy },
  row: { flexDirection: "row", gap: spacing.sm },
  item: { flex: 1 }, // four equal columns
  // A white box per action with a soft shadow, icon and name centred in it.
  action: {
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.white,
    // A lighter version of the palette's card shadow.
    shadowColor: colors.maroonInk,
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  icon: { width: 44, height: 44 },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.alert,
    borderWidth: 1.5,
    borderColor: colors.white,
  },
  boxDot: { position: "absolute", top: 8, right: 8 },
  pressed: { transform: [{ scale: 0.94 }], backgroundColor: colors.cream },
  label: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "600",
    color: colors.cocoa,
    textAlign: "center",
  },
});
