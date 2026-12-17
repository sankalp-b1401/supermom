import { router, Stack, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { Minus, Plus, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";

import { FormScreen } from "@/components/FormScreen";
import { RecipeArt } from "@/components/recipes/RecipeArt";
import { ICON_STROKE } from "@/components/TabBar";
import { Button, Chip, Input, Sheet, Text, toast } from "@/components/ui";
import { forgetRecipe } from "@/lib/import-sessions";
import { useSession } from "@/providers/SessionProvider";
import {
  COURSES,
  createRecipe,
  deleteRecipe,
  getRecipe,
  parseIngredient,
  updateRecipe,
  type IngredientLine,
  type Recipe,
  type RecipeInput,
  type RecipeStep,
} from "@/lib/recipes";
import {
  deleteRecipePhoto,
  pickRecipePhoto,
  uploadRecipePhoto,
  type PickedPhoto,
} from "@/lib/recipe-photos";
import { colors, radii, spacing, type } from "@/theme/tokens";

type StepDraft = { key: number; text: string; minutes: string };
type IngredientDraft = { key: number; text: string };

let nextKey = 1;
const key = () => nextKey++;

const toInt = (s: string) => {
  const n = parseInt(s.replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Manual recipe form: create a new recipe, edit one, or review an imported draft. */
export default function RecipeFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { profile } = useSession();
  const [original, setOriginal] = useState<Recipe | null>(null);
  const [loading, setLoading] = useState(!!id);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [course, setCourse] = useState<string[]>([]);
  const [prep, setPrep] = useState("");
  const [cook, setCook] = useState("");
  const [servings, setServings] = useState(2);
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([
    { key: key(), text: "" },
  ]);
  const [steps, setSteps] = useState<StepDraft[]>([
    { key: key(), text: "", minutes: "" },
  ]);
  const [tags, setTags] = useState("");
  const [notes, setNotes] = useState("");
  const [imageKey, setImageKey] = useState<string | null>(null); // the saved photo (Storage key or sample:…)
  const [picked, setPicked] = useState<PickedPhoto | null>(null); // a new photo, uploaded on save
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const lastIngredient = useRef<TextInputInstance | null>(null);

  useEffect(() => {
    if (!id) return;
    getRecipe(id)
      .then((r) => {
        if (!r) throw new Error("This recipe is no longer in your book.");
        setOriginal(r);
        setTitle(r.title);
        setDescription(r.description ?? "");
        setCuisine(r.cuisine ?? "");
        setCourse((r.course ?? []).filter(Boolean) as string[]);
        setPrep(r.prepTimeMin ? String(r.prepTimeMin) : "");
        setCook(r.cookTimeMin ? String(r.cookTimeMin) : "");
        setServings(r.servings);
        const ing = (r.ingredients ?? []).filter(Boolean) as IngredientLine[];
        setIngredients(
          ing.length
            ? ing.map((l) => ({ key: key(), text: l.raw }))
            : [{ key: key(), text: "" }],
        );
        const st = ([...(r.steps ?? [])].filter(Boolean) as RecipeStep[]).sort(
          (a, b) => a.order - b.order,
        );
        setSteps(
          st.length
            ? st.map((s) => ({
                key: key(),
                text: s.text,
                minutes: s.durationMin ? String(s.durationMin) : "",
              }))
            : [{ key: key(), text: "", minutes: "" }],
        );
        setTags((r.tags ?? []).filter(Boolean).join(", "));
        setNotes(r.notes ?? "");
        setImageKey(r.imageKey ?? null);
      })
      .catch((e) =>
        toast({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        }),
      )
      .finally(() => setLoading(false));
  }, [id]);

  const isDraft = original?.status === "DRAFT";
  const missing = isDraft
    ? ((original?.missingFields ?? []).filter(Boolean) as string[])
    : [];
  const screenTitle = !original
    ? "New recipe"
    : isDraft
      ? "Review draft"
      : "Edit recipe";

  const save = async () => {
    const lines = ingredients.map((i) => i.text.trim()).filter(Boolean);
    const stepList = steps.filter((s) => s.text.trim());
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the dish a name.";
    if (!lines.length) next.ingredients = "Add at least one ingredient.";
    if (!stepList.length) next.steps = "Add at least one step.";
    setErrors(next);
    if (Object.keys(next).length) return;

    // Keep what the nutrition engine (or an import) already worked out for lines the user didn't change.
    const byRaw = new Map(
      ((original?.ingredients ?? []).filter(Boolean) as IngredientLine[]).map(
        (l) => [l.raw, l],
      ),
    );
    const oldSteps = new Map(
      ((original?.steps ?? []).filter(Boolean) as RecipeStep[]).map((s) => [
        s.text,
        s,
      ]),
    );
    const prepMin = toInt(prep);
    const cookMin = toInt(cook);

    const input: RecipeInput = {
      title: title.trim(),
      description: description.trim() || null,
      cuisine: cuisine.trim() || null,
      course,
      prepTimeMin: prepMin,
      cookTimeMin: cookMin,
      totalTimeMin: prepMin || cookMin ? (prepMin ?? 0) + (cookMin ?? 0) : null,
      servings,
      ingredients: lines.map((raw) => byRaw.get(raw) ?? parseIngredient(raw)),
      steps: stepList.map((s, i) => {
        const text = s.text.trim();
        const old = oldSteps.get(text);
        return {
          ...(old ?? {}),
          order: i + 1,
          text,
          durationMin: toInt(s.minutes) ?? old?.durationMin ?? null,
        };
      }),
      tags: [
        ...new Set(
          tags
            .split(",")
            .map((t) => t.trim().replace(/^#/, ""))
            .filter(Boolean),
        ),
      ],
      notes: notes.trim() || null,
      status: "SAVED",
    };

    setSaving(true);
    try {
      input.imageKey = picked ? await uploadRecipePhoto(picked) : imageKey;
      const oldKey = original?.imageKey;
      if (oldKey && oldKey !== input.imageKey) deleteRecipePhoto(oldKey);
      if (original) {
        await updateRecipe(original.id, input);
        if (isDraft) void forgetRecipe(original.id); // an unfinished add-recipe chat about it is finished now
        router.back();
        toast(isDraft ? "Saved to your recipe book." : "Changes saved.");
      } else {
        const created = await createRecipe({
          ...input,
          dietFlags: [],
          isFavorite: false,
          timesCooked: 0,
          creator: {
            type: "SELF",
            name: profile?.displayName ?? "Me",
            userId: profile?.userId ?? null,
            handle: profile?.handle ?? null,
          },
          source: { type: "MANUAL" },
        });
        router.replace({
          pathname: "/recipe/[id]",
          params: { id: created.id },
        });
        toast(`"${created.title}" is in your book.`);
      }
    } catch (e) {
      toast({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaving(false);
    }
  };

  /** Drafts only (a saved recipe is deleted from its page). */
  const removeDraft = async () => {
    if (!original) return;
    setDeleting(true);
    try {
      await deleteRecipe(original.id);
      void forgetRecipe(original.id);
      if (original.imageKey) deleteRecipePhoto(original.imageKey);
      setConfirmDelete(false);
      router.back();
      toast(`Deleted "${original.title}".`);
    } catch (e) {
      toast({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: screenTitle }} />
        <ActivityIndicator color={colors.maroon} />
      </View>
    );
  }

  return (
    <FormScreen
      footer={
        <View style={{ gap: spacing.xs }}>
          <Button
            title={isDraft ? "Save to my book" : "Save recipe"}
            onPress={save}
            loading={saving}
            fullWidth
          />
          {isDraft && (
            <Button
              title="Delete draft"
              variant="ghost"
              onPress={() => setConfirmDelete(true)}
              disabled={saving}
              fullWidth
            />
          )}
        </View>
      }
    >
      <Stack.Screen options={{ title: screenTitle }} />

      {isDraft && (
        <View style={styles.draftNote}>
          <Text variant="bodyStrong" color="maroonInk">
            Imported by Supermom. Check it before saving.
          </Text>
          {missing.length ? (
            missing.map((m) => (
              <Text key={m} variant="small" color="warn">
                • {m}
              </Text>
            ))
          ) : (
            <Text variant="small" color="muted">
              Amounts and steps come from the source; fix anything that looks
              off.
            </Text>
          )}
        </View>
      )}

      <View style={{ gap: spacing.xs }}>
        <Text variant="small" color="muted" style={styles.label}>
          Photo (optional)
        </Text>
        {picked || imageKey ? (
          <View style={styles.photo}>
            {picked ? (
              <Image
                source={{ uri: picked.uri }}
                style={{ flex: 1 }}
                contentFit="cover"
                accessibilityLabel="Recipe photo"
              />
            ) : (
              <RecipeArt
                title={title || "Recipe"}
                imageKey={imageKey}
                height={PHOTO_HEIGHT}
              />
            )}
          </View>
        ) : (
          <View style={[styles.photo, styles.photoEmpty]}>
            <Text variant="small" color="muted" align="center">
              Add a photo of the dish. It shows on the recipe card and page.
            </Text>
          </View>
        )}
        <View style={styles.photoActions}>
          <Button
            title={picked || imageKey ? "Retake" : "Camera"}
            variant="secondary"
            size="sm"
            icon="photo_camera"
            onPress={() =>
              void pickRecipePhoto(true).then((p) => p && setPicked(p))
            }
          />
          <Button
            title="Gallery"
            variant="secondary"
            size="sm"
            icon="photo_library"
            onPress={() =>
              void pickRecipePhoto(false).then((p) => p && setPicked(p))
            }
          />
          {!!(picked || imageKey) && (
            <Button
              title="Remove"
              variant="ghost"
              size="sm"
              icon="delete"
              onPress={() => {
                setPicked(null);
                setImageKey(null);
              }}
            />
          )}
        </View>
      </View>

      <Input
        label="Dish name"
        value={title}
        onChangeText={setTitle}
        placeholder="Nani's rajma chawal"
        error={errors.title}
      />
      <Input
        label="Short description (optional)"
        value={description}
        onChangeText={setDescription}
        placeholder="Sunday lunch, the way Nani made it."
        multiline
      />
      <Input
        label="Cuisine (optional)"
        value={cuisine}
        onChangeText={setCuisine}
        placeholder="Punjabi"
      />

      <View style={{ gap: spacing.xs }}>
        <Text variant="small" color="muted" style={styles.label}>
          Course
        </Text>
        <View style={styles.wrap}>
          {COURSES.map((c) => (
            <Chip
              key={c}
              label={c}
              selected={course.includes(c)}
              onPress={() =>
                setCourse((cs) =>
                  cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c],
                )
              }
            />
          ))}
        </View>
      </View>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Input
            label="Prep (min)"
            value={prep}
            onChangeText={setPrep}
            keyboardType="number-pad"
            placeholder="15"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            label="Cook (min)"
            value={cook}
            onChangeText={setCook}
            keyboardType="number-pad"
            placeholder="30"
          />
        </View>
      </View>

      <View style={styles.servings}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Servings</Text>
          <Text variant="small" color="muted">
            How many people this recipe feeds.
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Fewer servings"
          style={styles.round}
          onPress={() => setServings((s) => Math.max(1, s - 1))}
        >
          <Minus size={18} strokeWidth={2} color={colors.maroon} />
        </Pressable>
        <Text variant="heading" style={{ minWidth: 28, textAlign: "center" }}>
          {servings}
        </Text>
        <Pressable
          accessibilityLabel="More servings"
          style={styles.round}
          onPress={() => setServings((s) => Math.min(50, s + 1))}
        >
          <Plus size={18} strokeWidth={2} color={colors.maroon} />
        </Pressable>
      </View>

      <View style={{ gap: spacing.sm }}>
        <Text variant="heading" color="maroonInk">
          Ingredients
        </Text>
        <Text variant="small" color="muted">
          One per line, the way you’d say it: “2 medium onions, finely chopped”.
        </Text>
        {ingredients.map((ing, i) => (
          <View key={ing.key} style={styles.lineRow}>
            <TextInput
              ref={i === ingredients.length - 1 ? lastIngredient : undefined}
              value={ing.text}
              onChangeText={(text) =>
                setIngredients((list) =>
                  list.map((x) => (x.key === ing.key ? { ...x, text } : x)),
                )
              }
              placeholder={
                i === 0 ? "1 cup rajma, soaked overnight" : "Next ingredient"
              }
              placeholderTextColor={colors.muted}
              selectionColor={colors.maroon}
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => {
                if (i === ingredients.length - 1 && ing.text.trim()) {
                  setIngredients((list) => [...list, { key: key(), text: "" }]);
                  setTimeout(() => lastIngredient.current?.focus(), 50);
                }
              }}
              style={styles.lineInput}
            />
            {ingredients.length > 1 && (
              <Pressable
                accessibilityLabel="Remove ingredient"
                hitSlop={8}
                onPress={() =>
                  setIngredients((list) =>
                    list.filter((x) => x.key !== ing.key),
                  )
                }
              >
                <X size={18} strokeWidth={ICON_STROKE} color={colors.muted} />
              </Pressable>
            )}
          </View>
        ))}
        {!!errors.ingredients && (
          <Text variant="small" color="warn">
            {errors.ingredients}
          </Text>
        )}
        <Button
          title="Add ingredient"
          variant="ghost"
          size="sm"
          icon="add"
          onPress={() =>
            setIngredients((list) => [...list, { key: key(), text: "" }])
          }
          style={{ alignSelf: "flex-start" }}
        />
      </View>

      <View style={{ gap: spacing.sm }}>
        <Text variant="heading" color="maroonInk">
          Steps
        </Text>
        {steps.map((st, i) => (
          <View key={st.key} style={styles.stepRow}>
            <View style={styles.stepNum}>
              <Text variant="small" color="white" style={{ fontWeight: "700" }}>
                {i + 1}
              </Text>
            </View>
            <View style={{ flex: 1, gap: spacing.xs }}>
              <TextInput
                value={st.text}
                onChangeText={(text) =>
                  setSteps((list) =>
                    list.map((x) => (x.key === st.key ? { ...x, text } : x)),
                  )
                }
                placeholder={
                  i === 0
                    ? "Pressure-cook the rajma with salt for 6 whistles."
                    : "Next step"
                }
                placeholderTextColor={colors.muted}
                selectionColor={colors.maroon}
                multiline
                style={[styles.lineInput, styles.stepInput]}
              />
              <View style={styles.minutes}>
                <TextInput
                  value={st.minutes}
                  onChangeText={(minutes) =>
                    setSteps((list) =>
                      list.map((x) =>
                        x.key === st.key ? { ...x, minutes } : x,
                      ),
                    )
                  }
                  placeholder="0"
                  placeholderTextColor={colors.muted}
                  keyboardType="number-pad"
                  style={styles.minutesInput}
                  accessibilityLabel={`Minutes for step ${i + 1}`}
                />
                <Text variant="small" color="muted">
                  min (optional)
                </Text>
                <View style={{ flex: 1 }} />
                {steps.length > 1 && (
                  <Pressable
                    hitSlop={8}
                    onPress={() =>
                      setSteps((list) => list.filter((x) => x.key !== st.key))
                    }
                  >
                    <Text variant="small" color="muted">
                      Remove
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          </View>
        ))}
        {!!errors.steps && (
          <Text variant="small" color="warn">
            {errors.steps}
          </Text>
        )}
        <Button
          title="Add step"
          variant="ghost"
          size="sm"
          icon="add"
          onPress={() =>
            setSteps((list) => [...list, { key: key(), text: "", minutes: "" }])
          }
          style={{ alignSelf: "flex-start" }}
        />
      </View>

      <Input
        label="Tags (optional)"
        value={tags}
        onChangeText={setTags}
        placeholder="Sunday, mom's, quick"
        hint="Separate tags with commas."
        autoCapitalize="none"
      />
      <Input
        label="Your notes (optional)"
        value={notes}
        onChangeText={setNotes}
        placeholder="Less chilli for Riya."
        multiline
      />

      <Sheet
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete "${original?.title ?? "this draft"}"?`}
      >
        <View style={{ gap: spacing.sm }}>
          <Text color="muted">The draft is removed from your book.</Text>
          <Button
            title="Delete draft"
            onPress={() => void removeDraft()}
            loading={deleting}
            fullWidth
          />
          <Button
            title="Keep it"
            variant="ghost"
            onPress={() => setConfirmDelete(false)}
            fullWidth
          />
        </View>
      </Sheet>
    </FormScreen>
  );
}

const PHOTO_HEIGHT = 200;

const styles = StyleSheet.create({
  photo: {
    height: PHOTO_HEIGHT,
    borderRadius: radii.md,
    overflow: "hidden",
    backgroundColor: colors.cream2,
  },
  photoEmpty: {
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: colors.line,
  },
  photoActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  draftNote: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.cream,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  label: { fontWeight: "600" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.md },
  servings: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  round: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
    alignItems: "center",
    justifyContent: "center",
  },
  lineRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  lineInput: {
    flex: 1,
    ...type.body,
    color: colors.ink,
    backgroundColor: colors.cream2,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
  },
  stepRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  stepNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.maroon,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 9,
  },
  stepInput: { minHeight: 64, textAlignVertical: "top" },
  minutes: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  minutesInput: {
    ...type.small,
    color: colors.ink,
    width: 52,
    textAlign: "center",
    backgroundColor: colors.cream2,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.sm,
    paddingVertical: 4,
  },
});
