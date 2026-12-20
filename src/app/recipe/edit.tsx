import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Camera, Images, Plus, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  StyleSheet,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";

import { goBack, Page, Pair, TopBar } from "@/components/Page";
import { Dish } from "@/components/recipes/Dish";
import {
  Art,
  Button,
  Chip,
  Chips,
  Confirm,
  Input,
  Link,
  Notice,
  Recovery,
  Rise,
  RoundButton,
  Skeleton,
  Stepper,
  Tabs,
  Text,
  toast,
} from "@/components/ui";
import { forgetRecipe } from "@/lib/import-sessions";
import {
  deleteRecipePhoto,
  pickRecipePhoto,
  uploadRecipePhoto,
  type PickedPhoto,
} from "@/lib/recipe-photos";
import {
  COURSES,
  createRecipe,
  deleteRecipe,
  formatMinutes,
  getRecipe,
  parseIngredient,
  parseMinutes,
  photoChoice,
  updateRecipe,
  waitForPicture,
  type IngredientLine,
  type Recipe,
  type RecipeInput,
  type RecipeStep,
} from "@/lib/recipes";
import { useSession } from "@/providers/SessionProvider";
import { colors, spacing } from "@/theme/tokens";

type Tab = "details" | "ingredients" | "steps" | "notes";
const TABS: { key: Tab; label: string }[] = [
  { key: "details", label: "Details" },
  { key: "ingredients", label: "Ingredients" },
  { key: "steps", label: "Steps" },
  { key: "notes", label: "Notes" },
];

type StepDraft = { key: number; text: string; minutes: string };
type IngredientDraft = { key: number; text: string };

let nextKey = 1;
const key = () => nextKey++;

const toInt = (s: string) => {
  const n = parseInt(s.replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const lowerFirst = (s: string) => s[0].toLowerCase() + s.slice(1);

/** The recipe form, in four sections: write a new recipe, edit one, or review an imported draft (`from=book`: opened from the cookbook; `photo=skipped`: they tapped Skip photo just before). */
export default function RecipeFormScreen() {
  const { id, from, photo } = useLocalSearchParams<{
    id?: string;
    from?: string;
    photo?: string;
  }>();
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
  const [offered, setOffered] = useState(false); // a photo was picked here, even if it was removed again
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<Tab>("details");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const clean = useRef<string | null>(null); // the form as it was opened, to tell whether anything changed
  const scroll = useRef<ScrollViewInstance>(null);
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
                minutes: formatMinutes(s.durationMin) ?? "",
              }))
            : [{ key: key(), text: "", minutes: "" }],
        );
        setTags((r.tags ?? []).filter(Boolean).join(", "));
        setNotes(r.notes ?? "");
        setImageKey(r.imageKey ?? null);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [id, attempt]);

  const isDraft = original?.status === "DRAFT";
  const missing = isDraft
    ? ((original?.missingFields ?? []).filter(Boolean) as string[])
    : [];

  // ───── leaving with changes ─────
  const now = JSON.stringify([
    title,
    description,
    cuisine,
    course,
    prep,
    cook,
    servings,
    ingredients.map((x) => x.text),
    steps.map((x) => [x.text, x.minutes]),
    tags,
    notes,
    imageKey,
    picked?.uri,
  ]);
  useEffect(() => {
    if (!loading && clean.current === null) clean.current = now;
  }, [loading, now]);
  const back = () => {
    if (clean.current !== null && clean.current !== now) setLeaving(true);
    else goBack();
    return true;
  };
  const latest = useRef(back);
  useEffect(() => {
    latest.current = back;
  });
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () =>
        latest.current(),
      );
      return () => sub.remove();
    }, []),
  );
  const pick = async (camera: boolean) => {
    const p = await pickRecipePhoto(camera);
    if (!p) return;
    setPicked(p);
    setOffered(true);
  };
  const show = (t: Tab) => {
    setTab(t);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const save = async () => {
    const lines = ingredients.map((i) => i.text.trim()).filter(Boolean);
    const stepList = steps.filter((s) => s.text.trim());
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the dish a name.";
    if (!lines.length) next.ingredients = "Add at least one ingredient.";
    if (!stepList.length) next.steps = "Add at least one step.";
    const unread = steps.findIndex(
      (s) => s.text.trim() && parseMinutes(s.minutes) === undefined,
    );
    if (unread >= 0)
      next.steps = `Write step ${unread + 1}’s time like 5 min or 30 sec.`;
    setErrors(next);
    if (Object.keys(next).length) {
      const first: Tab = next.title
        ? "details"
        : next.ingredients
          ? "ingredients"
          : "steps";
      show(first);
      toast({
        kind: "error",
        message: next.title ?? next.ingredients ?? next.steps,
      });
      return;
    }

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
          durationMin: parseMinutes(s.minutes) ?? null,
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
      // Their own photo wins: say so before it uploads, in case a picture is being made for this recipe.
      if (picked && original?.photoChoice === "SKIPPED")
        await updateRecipe(original.id, photoChoice("PROVIDED"));
      const skipped =
        isDraft && photo === "skipped" && !offered && !imageKey && !picked;
      Object.assign(
        input,
        photoChoice(skipped ? "SKIPPED" : offered ? "PROVIDED" : null),
      );
      const oldKey = original?.imageKey ?? null;
      const newKey = picked ? await uploadRecipePhoto(picked) : imageKey;
      // Sent only when they changed it: a picture may have arrived since this form was opened.
      if (newKey !== oldKey) input.imageKey = newKey;
      if (original) {
        await updateRecipe(original.id, input);
        if (oldKey && oldKey !== newKey) deleteRecipePhoto(oldKey);
        if (skipped) void waitForPicture(original.id);
        if (isDraft) void forgetRecipe(original.id); // an unfinished add-recipe chat about it is finished now
        if (isDraft && from === "book")
          router.replace({
            pathname: "/recipe/[id]",
            params: { id: original.id },
          });
        else goBack(); // the import or the recipe's page carries on from what was saved
        toast({
          kind: "success",
          message: isDraft ? `${input.title} is in your book` : "Changes saved",
        });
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
        toast({ kind: "success", message: `${created.title} is in your book` });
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
      goBack();
      toast({ kind: "success", message: "Draft deleted" });
    } catch (e) {
      toast({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setDeleting(false);
    }
  };

  const addIngredient = () => {
    setIngredients((list) => [...list, { key: key(), text: "" }]);
    setTimeout(() => lastIngredient.current?.focus(), 50);
  };

  const label = id
    ? isDraft
      ? "Review draft"
      : "Edit recipe"
    : "Write a recipe";
  if (loadError)
    return (
      <Page top={<TopBar label="Edit recipe" />}>
        <Recovery
          art="envelope"
          title="Recipe unavailable"
          message={loadError}
          onRetry={() => {
            setLoadError(null);
            setLoading(true);
            setAttempt((n) => n + 1);
          }}
        />
      </Page>
    );
  if (loading)
    return (
      <Page top={<TopBar label="Edit recipe" />}>
        <Skeleton height={96} radius={22} />
        <Skeleton height={47} />
        <Skeleton height={52} />
        <Skeleton height={52} />
        <Skeleton height={52} />
      </Page>
    );

  return (
    <View style={{ flex: 1 }}>
      <Page
        scrollRef={scroll}
        top={<TopBar label={label} onBack={back} />}
        header={
          <View style={styles.cover}>
            {original || picked || imageKey ? (
              <Dish
                title={title || "Recipe"}
                imageKey={imageKey}
                source={picked ? { uri: picked.uri } : null}
                size={95}
              />
            ) : (
              <Art name="book" size={95} />
            )}
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="eyebrow">
                {isDraft ? "Imported draft" : "Recipe book"}
              </Text>
              <Text variant="heading" numberOfLines={3}>
                {title.trim() || "A new recipe"}
              </Text>
            </View>
          </View>
        }
        contentStyle={{ paddingTop: 6 }}
        footer={
          <>
            <Button
              title={original && !isDraft ? "Save changes" : "Save recipe"}
              onPress={save}
              loading={saving}
              fullWidth
            />
            {isDraft && (
              <Button
                title="Delete draft"
                variant="danger"
                onPress={() => setConfirmDelete(true)}
                disabled={saving}
                fullWidth
              />
            )}
          </>
        }
      >
        {missing.length > 0 && (
          <Notice>
            {missing.length === 1
              ? `Still to check: ${lowerFirst(missing[0])}.`
              : `Still to check:\n${missing.map((m) => `• ${m}`).join("\n")}`}
          </Notice>
        )}
        <Tabs tabs={TABS} value={tab} onChange={show} />
        <Rise key={tab} style={{ gap: 18 }}>
          {tab === "details" && (
            <>
              <Input
                label="Dish name"
                value={title}
                onChangeText={setTitle}
                placeholder="Nani’s rajma chawal"
                error={errors.title}
              />
              <Pair>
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
              </Pair>
              <View style={styles.line}>
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  Servings
                </Text>
                <Stepper
                  label="servings"
                  value={String(servings)}
                  minusDisabled={servings <= 1}
                  plusDisabled={servings >= 50}
                  onMinus={() => setServings((s) => Math.max(1, s - 1))}
                  onPlus={() => setServings((s) => Math.min(50, s + 1))}
                />
              </View>
              <View style={{ gap: 8 }}>
                <Text variant="label">Course</Text>
                <Chips>
                  {COURSES.map((c) => (
                    <Chip
                      key={c}
                      multi
                      label={c}
                      selected={course.includes(c)}
                      onPress={() =>
                        setCourse((cs) =>
                          cs.includes(c)
                            ? cs.filter((x) => x !== c)
                            : [...cs, c],
                        )
                      }
                    />
                  ))}
                </Chips>
              </View>
              <Input
                label="Cuisine"
                value={cuisine}
                onChangeText={setCuisine}
                placeholder="Punjabi"
              />
              <Input
                label="Description"
                value={description}
                onChangeText={setDescription}
                placeholder="What makes this special?"
                multiline
                style={{ minHeight: 48, paddingTop: 14 }}
              />
              <View style={{ gap: 8 }}>
                <Text variant="label">Dish photo · optional</Text>
                <Pair>
                  <Button
                    title={picked || imageKey ? "Retake" : "Camera"}
                    variant="secondary"
                    icon={Camera}
                    grow
                    onPress={() =>
                      void pick(true)
                    }
                  />
                  <Button
                    title="Gallery"
                    variant="secondary"
                    icon={Images}
                    grow
                    onPress={() =>
                      void pick(false)
                    }
                  />
                </Pair>
                {!!(picked || imageKey) && (
                  <Link
                    title="Remove photo"
                    color="danger"
                    onPress={() => {
                      setPicked(null);
                      setImageKey(null);
                    }}
                  />
                )}
              </View>
            </>
          )}

          {tab === "ingredients" && (
            <>
              {ingredients.map((ing, i) => (
                <View key={ing.key} style={styles.line}>
                  <View style={{ flex: 1 }}>
                    <Input
                      ref={
                        i === ingredients.length - 1
                          ? lastIngredient
                          : undefined
                      }
                      accessibilityLabel={`Ingredient ${i + 1}`}
                      value={ing.text}
                      onChangeText={(text) =>
                        setIngredients((list) =>
                          list.map((x) =>
                            x.key === ing.key ? { ...x, text } : x,
                          ),
                        )
                      }
                      placeholder={
                        i === 0
                          ? "1 cup rajma, soaked overnight"
                          : "Next ingredient"
                      }
                      returnKeyType="next"
                      submitBehavior="submit"
                      onSubmitEditing={() => {
                        if (i === ingredients.length - 1 && ing.text.trim())
                          addIngredient();
                      }}
                    />
                  </View>
                  {ingredients.length > 1 && (
                    <RoundButton
                      icon={X}
                      tone="plain"
                      label={`Remove ingredient ${i + 1}`}
                      onPress={() =>
                        setIngredients((list) =>
                          list.filter((x) => x.key !== ing.key),
                        )
                      }
                    />
                  )}
                </View>
              ))}
              {!!errors.ingredients && (
                <Text variant="small" color="danger">
                  {errors.ingredients}
                </Text>
              )}
              <Link
                title="Add ingredient"
                icon={Plus}
                onPress={addIngredient}
              />
            </>
          )}

          {tab === "steps" && (
            <>
              {steps.map((st, i) => (
                <View key={st.key} style={styles.step}>
                  <Input
                    label={`Step ${i + 1}`}
                    value={st.text}
                    onChangeText={(text) =>
                      setSteps((list) =>
                        list.map((x) =>
                          x.key === st.key ? { ...x, text } : x,
                        ),
                      )
                    }
                    placeholder={
                      i === 0
                        ? "Pressure-cook the rajma with salt for 6 whistles."
                        : "Next step"
                    }
                    multiline
                  />
                  <View
                    style={[
                      styles.line,
                      {
                        alignItems: "flex-end",
                        justifyContent: "space-between",
                      },
                    ]}
                  >
                    <View style={{ width: 150 }}>
                      <Input
                        label="Time"
                        accessibilityLabel={`Time for step ${i + 1}`}
                        value={st.minutes}
                        onChangeText={(minutes) =>
                          setSteps((list) =>
                            list.map((x) =>
                              x.key === st.key ? { ...x, minutes } : x,
                            ),
                          )
                        }
                        placeholder="5 min or 30 sec"
                        autoCapitalize="none"
                      />
                    </View>
                    {steps.length > 1 && (
                      <View style={{ height: 52, justifyContent: "center" }}>
                        <Link
                          title="Remove"
                          label={`Remove step ${i + 1}`}
                          onPress={() =>
                            setSteps((list) =>
                              list.filter((x) => x.key !== st.key),
                            )
                          }
                        />
                      </View>
                    )}
                  </View>
                </View>
              ))}
              {!!errors.steps && (
                <Text variant="small" color="danger">
                  {errors.steps}
                </Text>
              )}
              <Link
                title="Add step"
                icon={Plus}
                onPress={() =>
                  setSteps((list) => [
                    ...list,
                    { key: key(), text: "", minutes: "" },
                  ])
                }
              />
            </>
          )}

          {tab === "notes" && (
            <>
              <Input
                label="Notes"
                value={notes}
                onChangeText={setNotes}
                placeholder="Family tips or substitutions"
                multiline
              />
              <Input
                label="Tags"
                value={tags}
                onChangeText={setTags}
                placeholder="Sunday, quick"
                hint="Separate with commas."
                autoCapitalize="none"
              />
            </>
          )}
        </Rise>
      </Page>

      <Confirm
        visible={confirmDelete}
        title="Delete draft?"
        message={`${original?.title ?? "This recipe"} will be removed from your drafts.`}
        keep="Keep draft"
        action="Delete draft"
        busy={deleting}
        onKeep={() => setConfirmDelete(false)}
        onConfirm={() => void removeDraft()}
      />
      <Confirm
        visible={leaving}
        title="Leave without saving?"
        message={
          id
            ? "Your changes to this recipe will be lost."
            : "This recipe hasn’t been saved yet."
        }
        keep="Keep editing"
        action="Discard changes"
        onKeep={() => setLeaving(false)}
        onConfirm={() => {
          setLeaving(false);
          goBack();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 119,
    paddingVertical: 12,
    paddingHorizontal: spacing.gutter,
    marginBottom: 12,
    backgroundColor: colors.cream2,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  step: {
    gap: 14,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
});
