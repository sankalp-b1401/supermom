import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import {
  router,
  Stack,
  useFocusEffect,
  useLocalSearchParams,
} from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import {
  Camera,
  ClipboardPaste,
  Images,
  Link,
  Mic,
  RotateCcw,
  SendHorizontal,
  SkipForward,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Bubble, CHAT, Meta, TextBubble } from "@/components/chat/Bubble";
import { RecipeFormCard, SavedRecipeCard } from "@/components/chat/Cards";
import { LinkPreview, PhotoGrid, type Photo } from "@/components/chat/Media";
import { OptionsBubble, type Option } from "@/components/chat/Options";
import { PhotoPreview } from "@/components/chat/PhotoPreview";
import { VoiceRecorder, type Recording } from "@/components/chat/Recorder";
import { VoiceNote } from "@/components/chat/VoiceNote";
import { TypingBubble, WorkingRow } from "@/components/chat/Working";
import { Mascot } from "@/components/Mascot";
import { Button, Sheet, Text, toast } from "@/components/ui";
import {
  answerDraft,
  findLink,
  getImportJob,
  isDuplicate,
  isImportMode,
  isYouTube,
  replyToImport,
  startImport,
  stepIndex,
  uploadForImport,
  watchImport,
  type ImportJob,
  type ImportKind,
  type ImportMode,
} from "@/lib/imports";
import { clearSession, loadSession, saveSession } from "@/lib/import-sessions";
import {
  deleteRecipe,
  fetchRecipe,
  refreshNutrition,
  updateRecipe,
  type Recipe,
} from "@/lib/recipes";
import { pickRecipePhoto, uploadRecipePhoto } from "@/lib/recipe-photos";
import { colors, radii, spacing, type } from "@/theme/tokens";

/*
 * F3 add-recipe chat (WhatsApp-style). One conversation for the three ways that need reading: voice, link, photos.
 *   choose    the agent offers the three ways inside its first message
 *   voice     recorder in the composer → sent as a voice note
 *   link      the agent's message holds the link box → sent with a preview
 *   photos    camera/gallery sheet → preview → sent as an album
 *   working   "got it" + the stirring pot while the backend imports (onUpdateImportJob)
 *   questions the agent asks for what the source left out; the cook types or records the answer. The agent's
 *             questions are on the import job (agentMessage, agentTurn) and there's no recipe until they're done.
 *             The earlier version (IMPORT_AGENT off) creates the recipe first and lists them in missingFields.
 *   review    the finished draft as a form card: Review (full form, save there) or Save as it is
 *   done      saved: the recipe card with a link to its page
 * Once a source is sent, the chat is saved on the phone (lib/import-sessions) until the recipe is saved or
 * deleted, or the import fails. Leaving before that leaves a red dot on the button it was started from (Home,
 * My recipes "+"); tapping it offers Continue (`resume=1`: this chat comes back as it was, and a running import
 * is followed again) or Start a new one (the old draft is deleted). A finished chat isn't kept: the next visit
 * starts fresh. Android "Share → Supermom" lands here with the shared link or photos already sent.
 */

const MAX_PHOTOS = 4;

type Phase =
  | "choose"
  | "voice"
  | "link"
  | "photos"
  | "working"
  | "questions"
  | "photo"
  | "review"
  | "done";
type Menu = "start" | "question" | "photo" | "duplicate" | "after";
type Msg = { id: number; at: number } & (
  | { kind: "text"; from: "agent" | "user"; text: string }
  | {
      kind: "options";
      menu: Menu;
      text: string;
      options: Option[];
      chosen?: string | null;
    }
  | { kind: "voice"; rec: Recording }
  | { kind: "photos"; photos: Photo[] }
  | { kind: "link"; url: string }
  | { kind: "linkBox"; sent?: string }
  | { kind: "working"; source: Source }
  | {
      kind: "form";
      locked?: boolean;
      deleted?: boolean;
      recipe?: Recipe; // the draft as it was when deleted (the screen's `recipe` moves on)
    }
  | { kind: "saved"; recipe: Recipe }
);
type WithoutMeta<T> = T extends unknown ? Omit<T, "id" | "at"> : never;
type NewMsg = WithoutMeta<Msg>;
type Source = "voice" | "youtube" | "web" | "photos" | "text";

const START: Option[] = [
  {
    id: "VOICE",
    label: "Voice note",
    hint: "Say it like you would to a friend",
    Icon: Mic,
  },
  {
    id: "LINK",
    label: "Paste a link",
    hint: "YouTube video or recipe website",
    Icon: Link,
  },
  {
    id: "IMAGE",
    label: "Snapshot",
    hint: "Handwritten notes or a cookbook page",
    Icon: Camera,
  },
];
const PHOTO_OPTIONS: Option[] = [
  { id: "camera", label: "Take a photo", Icon: Camera },
  { id: "gallery", label: "Choose from gallery", Icon: Images },
  { id: "skip", label: "Skip", Icon: SkipForward },
];
const ASK_AGAIN = "answered"; // marks a question's options as done without choosing one

// ───── saving an unfinished chat ─────
/** Phases between sending a source and saving or deleting the recipe: leaving here can be resumed. */
const UNFINISHED: Phase[] = ["working", "questions", "photo", "review"];
const MODE_OF: Record<Source, ImportMode | null> = {
  voice: "VOICE",
  youtube: "LINK",
  web: "LINK",
  photos: "IMAGE",
  text: null, // shared text has no button to come back to
};
type Stored = {
  msgs: Msg[];
  phase: Phase;
  questions: string[];
  skipped: string[];
  changed: boolean;
  turn?: number | null;
};
// Option icons are components: stored by option id, put back on restore.
const ICONS: Record<string, Option["Icon"]> = {
  VOICE: Mic,
  LINK: Link,
  IMAGE: Camera,
  camera: Camera,
  gallery: Images,
  skip: SkipForward,
  again: RotateCcw,
  another: RotateCcw,
};
const storable = (m: Msg): Msg =>
  m.kind === "options"
    ? { ...m, options: m.options.map(({ Icon: _icon, ...o }) => o) }
    : m;
const revive = (m: Msg): Msg =>
  m.kind === "options"
    ? { ...m, options: m.options.map((o) => ({ ...o, Icon: ICONS[o.id] })) }
    : m;
const newChatId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const ACK: Record<Source, string> = {
  voice: "Got it! Listening to your voice note…",
  youtube: "Got it! Opening the video…",
  web: "Got it! Opening the page…",
  photos: "Got it! Reading your photos…",
  text: "Got it! Reading your recipe…",
};
const READING: Record<Source, string[]> = {
  voice: [
    "Listening to your voice note…",
    "Catching every masala…",
    "Noting the amounts…",
  ],
  youtube: [
    "Watching the video…",
    "Reading the description…",
    "Noting down the ingredients…",
  ],
  web: [
    "Reading the page…",
    "Skipping the life story…",
    "Finding the recipe card…",
  ],
  photos: [
    "Reading the handwriting…",
    "Deciphering the notes…",
    "Spotting the amounts…",
  ],
  text: ["Reading your recipe…", "Noting the amounts…"],
};
const WRITING = [
  "Writing out the recipe…",
  "Measuring the masalas…",
  "Lining up the steps…",
];
const NUTRITION = [
  "Working out nutrition…",
  "Counting the calories…",
  "Almost ready…",
];

let nextId = 1;
/** Restored messages keep their ids: new ones start above them. */
const idsAbove = (max: number) => {
  nextId = Math.max(nextId, max + 1);
};
const startMenu = (
  text = "Hi! How would you like to add your recipe?",
): Msg => ({
  id: nextId++,
  at: Date.now(),
  kind: "options",
  menu: "start",
  text,
  options: START,
  chosen: null,
});
const extOf = (mime: string | null | undefined, fallback: string) => {
  const sub = mime?.split("/")[1];
  return sub ? sub.replace("jpeg", "jpg") : fallback;
};
const recordingFile = (uri: string) => ({
  uri,
  mimeType: "audio/mp4",
  ext: uri.split(".").pop() || "m4a",
});
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function AddRecipeChat() {
  const params = useLocalSearchParams<{
    mode?: string;
    shared?: string;
    resume?: string; // "1": bring back the unfinished chat for `mode`
  }>();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>("choose");
  // From a Home button (Link / Camera / Voice) the chat opens on that choice: their pick as a bubble, then the
  // agent's prompt, without the menu of ways in.
  const [msgs, setMsgs] = useState<Msg[]>(() =>
    isImportMode(params.mode) ? [] : [startMenu()],
  );
  const [job, setJob] = useState<ImportJob | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  // The agent's question being answered (the job's agentTurn). Null when the agent didn't run this import.
  const [turn, setTurn] = useState<number | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null); // the link, while the agent asks what to do
  const [draft, setDraft] = useState(""); // the answer box
  const [link, setLink] = useState(""); // the link box inside the agent's message
  const [recording, setRecording] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sourceSheet, setSourceSheet] = useState(false);
  const [typing, setTyping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false); // answers changed amounts or servings → recalculate nutrition
  const reviewing = useRef(false);
  // Questions the cook skipped. The draft on the server still lists them, so its `remaining` would bring them back.
  const skipped = useRef(new Set<string>());
  const stopWatch = useRef<(() => void) | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // The saved copy of this chat (see the top of the file).
  const chatId = useRef(newChatId());
  const mode = useRef<ImportMode | null>(null); // the button it came from, once a source is sent
  const jobId = useRef<string | null>(null);
  const persisted = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const push = useCallback((...add: NewMsg[]) => {
    setMsgs((m) => [
      ...m,
      ...add.map((x) => ({ ...x, id: nextId++, at: Date.now() }) as Msg),
    ]);
  }, []);
  const say = useCallback(
    (text: string) => push({ kind: "text", from: "agent", text }),
    [push],
  );
  const patch = useCallback(
    (pred: (m: Msg) => boolean, change: Partial<Msg>) => {
      setMsgs((ms) =>
        ms.map((m) => (pred(m) ? ({ ...m, ...change } as Msg) : m)),
      );
    },
    [],
  );
  const dropWorking = useCallback(
    () => setMsgs((ms) => ms.filter((m) => m.kind !== "working")),
    [],
  );

  const showStart = useCallback(
    (text?: string) => {
      push(startMenu(text));
      setPhase("choose");
    },
    [push],
  );

  useEffect(() => () => stopWatch.current?.(), []);

  // ───── the import ─────
  const askNext = useCallback(
    (qs: string[], first: boolean) => {
      setQuestions(qs);
      if (qs.length) {
        if (first)
          say(
            `I've got most of it! ${qs.length === 1 ? "One detail is" : `${qs.length} details are`} missing.`,
          );
        push({
          kind: "options",
          menu: "question",
          text: qs[0],
          options: [
            { id: "skip", label: "Skip, I don't know", Icon: SkipForward },
          ],
          chosen: null,
        });
        setPhase("questions");
      } else {
        // Last question: a photo of the dish for the recipe card.
        push({
          kind: "options",
          menu: "photo",
          text: first
            ? "Looks complete! Would you like to add a photo of the dish?"
            : "That's everything! Would you like to add a photo of the dish?",
          options: PHOTO_OPTIONS,
          chosen: null,
        });
        setPhase("photo");
      }
    },
    [push, say],
  );

  const showForm = useCallback(() => {
    say("Here's your recipe. Review it, or save it as it is.");
    push({ kind: "form" });
    setPhase("review");
  }, [push, say]);

  const onReady = useCallback(
    async (recipeId: string, j: ImportJob) => {
      try {
        const r = await fetchRecipe(recipeId);
        if (!r) throw new Error("The draft went missing.");
        setRecipe(r);
        dropWorking();
        if (j.agentTurn != null) {
          // The agent has asked everything already; missingFields is what the cook left blank.
          setTurn(j.agentTurn);
          if (j.agentMessage) say(j.agentMessage);
          askNext([], j.agentTurn === 0);
        } else
          askNext((r.missingFields ?? []).filter(Boolean) as string[], true);
      } catch (e) {
        dropWorking();
        say(errText(e));
        showStart("Want to try again?");
      } finally {
        setTyping(false);
      }
    },
    [askNext, dropWorking, say, showStart],
  );

  /** The agent's message: what is missing, or what was wrong with the last reply. */
  const showQuestion = useCallback(
    (j: ImportJob) => {
      const text = j.agentMessage || "Could you tell me a bit more?";
      const quick = (j.quickReplies ?? []).filter(Boolean) as string[];
      dropWorking();
      setTyping(false);
      setTurn(j.agentTurn ?? 0);
      if (quick.length)
        push({
          kind: "options",
          menu: "question",
          text,
          options: quick.map((q) => ({ id: q, label: q })),
          chosen: null,
        });
      else say(text);
      setPhase("questions");
    },
    [dropWorking, push, say],
  );

  const follow = useCallback(
    (id: string, answered?: number) => {
      stopWatch.current?.();
      stopWatch.current = watchImport(
        id,
        (j) => {
          setJob(j);
          if (j.status === "READY" && j.recipeId) {
            stopWatch.current?.();
            void onReady(j.recipeId, j);
          } else if (j.status === "NEEDS_INPUT") {
            stopWatch.current?.();
            showQuestion(j);
          } else if (j.status === "NOT_A_RECIPE" || j.status === "FAILED") {
            stopWatch.current?.();
            dropWorking();
            setTyping(false);
            say(j.error || j.progressMessage || "That didn't work.");
            showStart("Want to try another way?");
          }
        },
        answered,
      );
    },
    [dropWorking, onReady, say, showQuestion, showStart],
  );

  const run = useCallback(
    async (
      source: Source,
      input: Parameters<typeof startImport>[0],
      upload?: () => Promise<string[]>,
    ) => {
      // A new import: this chat now belongs to that button (a new one replaces any older unfinished one there).
      mode.current = MODE_OF[source];
      jobId.current = null;
      setRecipe(null);
      setTurn(null);
      setPhase("working");
      push(
        { kind: "text", from: "agent", text: ACK[source] },
        { kind: "working", source },
      );
      try {
        const s3Keys = upload ? await upload() : undefined;
        const started = await startImport({ ...input, s3Keys });
        if (isDuplicate(started)) {
          dropWorking();
          setDuplicate(input.url ?? "");
          setJob(started);
          push({
            kind: "options",
            menu: "duplicate",
            text:
              started.progressMessage ??
              "You've already added this link to your book.",
            options: [
              { id: "open", label: "Open the saved recipe" },
              { id: "again", label: "Import it again", Icon: RotateCcw },
            ],
            chosen: null,
          });
          setPhase("choose");
          return;
        }
        setJob(started);
        jobId.current = started.id;
        follow(started.id);
      } catch (e) {
        dropWorking();
        say(errText(e));
        showStart("Want to try again?");
      }
    },
    [push, say, dropWorking, follow, showStart],
  );

  // ───── the three ways in ─────
  const sendLink = useCallback(
    (url: string, force = false) => {
      patch((m) => m.kind === "linkBox" && !m.sent, {
        sent: url,
      } as Partial<Msg>);
      push({ kind: "link", url });
      setLink("");
      void run(isYouTube(url) ? "youtube" : "web", {
        kind: "LINK",
        url,
        force,
      });
    },
    [patch, push, run],
  );
  const sendPhotos = useCallback(
    (ps: Photo[]) => {
      push({ kind: "photos", photos: ps });
      setPhotos([]);
      void run("photos", { kind: "IMAGE" }, () =>
        uploadForImport(
          ps.map((p) => ({ ...p, ext: extOf(p.mimeType, "jpg") })),
        ),
      );
    },
    [push, run],
  );
  const sendVoice = (rec: Recording) => {
    setRecording(false);
    push({ kind: "voice", rec });
    if (phase === "questions") void answer({ uri: rec.uri });
    else
      void run("voice", { kind: "VOICE" }, () =>
        uploadForImport([recordingFile(rec.uri)]),
      );
  };

  const choose = useCallback(
    (mode: ImportMode, fromHome = false) => {
      patch(
        (m) => m.kind === "options" && m.menu === "start" && m.chosen == null,
        { chosen: mode } as Partial<Msg>,
      );
      const label = START.find((o) => o.id === mode)!.label;
      push({ kind: "text", from: "user", text: label });
      if (mode === "VOICE") {
        say(
          "Go ahead! Tell me the dish, the ingredients with amounts, and the steps. Hinglish is perfect. Tap the mic to start.",
        );
        setPhase("voice");
      } else if (mode === "LINK") {
        push({ kind: "linkBox" });
        setPhase("link");
        Clipboard.getStringAsync()
          .then((s) => {
            const url = findLink(s);
            if (url) setLink((d) => d || url);
          })
          .catch(() => {});
      } else {
        say(
          `Snap a handwritten recipe or a cookbook page. You can send up to ${MAX_PHOTOS} photos.`,
        );
        setPhase("photos");
        if (!fromHome) setSourceSheet(true); // from the Home camera icon, wait for a tap on the camera button
      }
    },
    [patch, push, say],
  );

  // ───── the saved copy ─────
  // Written on every change while unfinished; removed once the chat is finished (saved, deleted, failed).
  useEffect(() => {
    const m = mode.current;
    if (!m) return;
    if (UNFINISHED.includes(phase)) {
      const asking = phase === "questions" && turn != null; // the agent asks before there is a recipe
      if (phase !== "working" && !asking && !recipe) return; // still loading the draft
      persisted.current = true;
      void saveSession({
        chatId: chatId.current,
        mode: m,
        jobId: jobId.current,
        recipeId: recipe?.id ?? null,
        savedAt: Date.now(),
        state: {
          msgs: msgs.map(storable),
          phase,
          questions,
          skipped: [...skipped.current],
          changed,
          turn,
        } satisfies Stored,
      });
    } else if (persisted.current) {
      persisted.current = false;
      void clearSession(m, chatId.current);
    }
  }, [phase, msgs, questions, changed, recipe, job, turn]);

  /** Continue: the unfinished chat for this button, as it was. */
  async function resume(m: ImportMode) {
    const s = await loadSession(m);
    if (!s) {
      choose(m, true);
      return;
    }
    const st = s.state as Stored;
    chatId.current = s.chatId;
    mode.current = m;
    jobId.current = s.jobId ?? null;
    persisted.current = true;
    const restored = st.msgs.map(revive);
    idsAbove(Math.max(...restored.map((x) => x.id)));
    skipped.current = new Set(st.skipped);
    setChanged(st.changed);
    setQuestions(st.questions);
    setTurn(st.turn ?? null);
    setMsgs(restored);
    setPhase(st.phase);
    say("Welcome back! Let's pick up where you left off.");
    const gone = (text: string) => {
      dropWorking();
      say(text);
      showStart("Would you like to add a recipe?");
    };
    if (st.phase === "working") {
      if (!s.jobId)
        return gone("That one didn't finish sending, so let's start again.");
      const j = await getImportJob(s.jobId).catch(() => null);
      if (!j) return gone("I lost track of that import, sorry.");
      setJob(j);
      follow(j.id); // reads the job straight away: if it finished meanwhile, this carries on from there
      return;
    }
    if (st.phase === "questions" && st.turn != null) {
      const j = s.jobId ? await getImportJob(s.jobId).catch(() => null) : null;
      if (!j) return gone("I lost track of that recipe, sorry.");
      setJob(j);
      if (j.status === "NEEDS_INPUT" && j.agentTurn === st.turn) return; // the same question is still open
      // They replied before leaving: carry on from wherever the agent is now.
      closeQuestion();
      setTyping(true);
      follow(j.id, st.turn);
      return;
    }
    const r = s.recipeId
      ? await fetchRecipe(s.recipeId).catch(() => null)
      : null;
    if (!r) return gone("That draft isn't in your book any more.");
    if (r.status === "SAVED")
      return gone("You saved this one already. It's in your book.");
    setRecipe(r);
    if (st.phase === "questions") {
      // An answer may have landed after they left: ask what is still open.
      const qs = ((r.missingFields ?? []).filter(Boolean) as string[]).filter(
        (q) => !skipped.current.has(q),
      );
      if (qs[0] !== st.questions[0]) {
        patch(
          (x) =>
            x.kind === "options" && x.menu === "question" && x.chosen == null,
          { chosen: ASK_AGAIN } as Partial<Msg>,
        );
        askNext(qs, false);
      } else setQuestions(qs);
    }
  }

  // ───── deleting the draft ─────
  const markDeleted = useCallback(
    (r: Recipe) =>
      patch((m) => m.kind === "form" && !m.locked, {
        locked: true,
        deleted: true,
        recipe: r,
      } as Partial<Msg>),
    [patch],
  );
  const removeDraft = async () => {
    if (!recipe) return;
    setDeleting(true);
    try {
      await deleteRecipe(recipe.id);
      setConfirmDelete(false);
      markDeleted(recipe);
      push({ kind: "text", from: "user", text: "Delete this recipe" });
      showStart("Deleted. Would you like to add another recipe?");
    } catch (e) {
      toast({ kind: "error", message: errText(e) });
    } finally {
      setDeleting(false);
    }
  };

  // ───── answers ─────
  function closeQuestion(chosen = ASK_AGAIN) {
    patch(
      (m) => m.kind === "options" && m.menu === "question" && m.chosen == null,
      { chosen } as Partial<Msg>,
    );
  }
  /** A reply to the agent. Its next message arrives on the job. */
  async function reply(a: { text?: string; uri?: string }, quick?: string) {
    const id = jobId.current;
    if (!id || turn == null) return;
    setTyping(true);
    try {
      const s3Key = a.uri
        ? (await uploadForImport([recordingFile(a.uri)]))[0]
        : undefined;
      await replyToImport({ jobId: id, turn, text: a.text, s3Key });
    } catch (e) {
      // It may have arrived even though the answer to us didn't.
      const j = await getImportJob(id).catch(() => null);
      if (!j || (j.status === "NEEDS_INPUT" && j.agentTurn === turn)) {
        say(errText(e));
        setTyping(false);
        return;
      }
    }
    closeQuestion(quick);
    follow(id, turn);
  }
  async function answer(a: { text?: string; uri?: string }) {
    if (turn != null) return reply(a);
    if (!recipe || !questions.length) return;
    const question = questions[0];
    setTyping(true);
    try {
      const s3Key = a.uri
        ? (await uploadForImport([recordingFile(a.uri)]))[0]
        : undefined;
      const res = await answerDraft({
        recipeId: recipe.id,
        question,
        answer: a.text,
        s3Key,
      });
      if (!res.answered) {
        say(res.reply); // it asked again; the same question stays open
        return;
      }
      patch(
        (m) =>
          m.kind === "options" && m.menu === "question" && m.chosen == null,
        { chosen: ASK_AGAIN } as Partial<Msg>,
      );
      say(res.reply);
      setChanged(true);
      const r = await fetchRecipe(recipe.id);
      if (r) setRecipe(r);
      askNext(
        ((res.remaining ?? []).filter(Boolean) as string[]).filter(
          (q) => !skipped.current.has(q),
        ),
        false,
      );
    } catch (e) {
      say(errText(e));
    } finally {
      setTyping(false);
    }
  }
  const sendAnswer = () => {
    const text = draft.trim();
    if (!text || typing) return;
    push({ kind: "text", from: "user", text });
    setDraft("");
    void answer({ text });
  };
  const skip = () => {
    patch(
      (m) => m.kind === "options" && m.menu === "question" && m.chosen == null,
      { chosen: "skip" } as Partial<Msg>,
    );
    push({ kind: "text", from: "user", text: "Skip, I don't know" });
    skipped.current.add(questions[0]);
    say("No problem, you can add it later.");
    askNext(questions.slice(1), false);
  };

  // ───── review and save ─────
  const onSaved = useCallback(
    (r: Recipe) => {
      patch((m) => m.kind === "form", { locked: true } as Partial<Msg>);
      setRecipe(r);
      say("Saved! It’s in your recipe book now.");
      push(
        { kind: "saved", recipe: r },
        {
          kind: "options",
          menu: "after",
          text: "Anything else?",
          options: [
            { id: "another", label: "Add another recipe", Icon: RotateCcw },
          ],
          chosen: null,
        },
      );
      setPhase("done");
    },
    [patch, push, say],
  );

  const save = async () => {
    if (!recipe) return;
    setSaving(true);
    try {
      await updateRecipe(recipe.id, { status: "SAVED", missingFields: [] });
      if (changed) void refreshNutrition(recipe.id);
      onSaved({ ...recipe, status: "SAVED", missingFields: [] });
    } catch (e) {
      toast({ kind: "error", message: errText(e) });
    } finally {
      setSaving(false);
    }
  };
  const review = async () => {
    if (!recipe) return;
    if (changed) void refreshNutrition(recipe.id);
    if (
      turn == null &&
      questions.length !== (recipe.missingFields ?? []).filter(Boolean).length
    ) {
      await updateRecipe(recipe.id, { missingFields: questions }).catch(
        () => {},
      );
    }
    reviewing.current = true;
    router.push({ pathname: "/recipe/edit", params: { id: recipe.id } });
  };
  // Back from the form: saved there → the recipe card; backed out → stay on the form card.
  useFocusEffect(
    useCallback(() => {
      if (!reviewing.current || !recipe) return;
      reviewing.current = false;
      void fetchRecipe(recipe.id).then((r) => {
        if (!r) {
          // deleted on the form
          markDeleted(recipe);
          showStart(
            "That draft is deleted. Would you like to add another recipe?",
          );
          return;
        }
        if (r.status === "SAVED") onSaved(r);
        else setRecipe(r);
      });
    }, [recipe, onSaved, markDeleted, showStart]),
  );

  const addPhoto = async (menuId: number, id: string) => {
    if (!recipe) return;
    patch((x) => x.id === menuId, { chosen: id } as Partial<Msg>);
    if (id === "skip") {
      push({ kind: "text", from: "user", text: "Skip" });
      showForm();
      return;
    }
    const photo = await pickRecipePhoto(id === "camera");
    if (!photo) {
      patch((x) => x.id === menuId, { chosen: null } as Partial<Msg>); // cancelled: let them choose again
      return;
    }
    push({ kind: "photos", photos: [photo] });
    setTyping(true);
    try {
      const imageKey = await uploadRecipePhoto(photo);
      await updateRecipe(recipe.id, { imageKey });
      setRecipe({ ...recipe, imageKey });
      say("Looks delicious! I've added it to the recipe.");
    } catch (e) {
      say(
        `I couldn't add the photo (${errText(e)}). You can add one later from the recipe form.`,
      );
    } finally {
      setTyping(false);
    }
    showForm();
  };

  const onOption = (m: Extract<Msg, { kind: "options" }>, id: string) => {
    if (m.menu === "start") choose(id as ImportMode);
    else if (m.menu === "question" && turn != null) {
      if (typing) return;
      push({ kind: "text", from: "user", text: id });
      void reply({ text: id }, id);
    } else if (m.menu === "question") skip();
    else if (m.menu === "photo") void addPhoto(m.id, id);
    else if (m.menu === "after") {
      patch((x) => x.id === m.id, { chosen: id } as Partial<Msg>);
      restart();
    } else if (m.menu === "duplicate") {
      patch((x) => x.id === m.id, { chosen: id } as Partial<Msg>);
      if (id === "open" && job?.recipeId)
        router.push({ pathname: "/recipe/[id]", params: { id: job.recipeId } });
      else if (duplicate) {
        push({ kind: "text", from: "user", text: "Import it again" });
        sendLink(duplicate, true);
        setDuplicate(null);
      }
    }
  };

  const restart = () => {
    stopWatch.current?.();
    setMsgs([]);
    setJob(null);
    setRecipe(null);
    setQuestions([]);
    setTurn(null);
    setTyping(false);
    skipped.current.clear();
    setDuplicate(null);
    setChanged(false);
    setRecording(false);
    mode.current = null;
    jobId.current = null;
    persisted.current = false;
    chatId.current = newChatId();
    setTimeout(() => showStart("What would you like to add next?"), 0);
  };

  // First message, and the shortcut from Home (mic / camera / link) or Share → Supermom.
  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  useEffect(() => {
    // Deferred a tick so the greeting renders first (and so StrictMode's second mount doesn't run it twice).
    const t = setTimeout(() => {
      if (params.shared && hasShareIntent) {
        const url = shareIntent.webUrl ?? findLink(shareIntent.text);
        const images = (shareIntent.files ?? [])
          .filter((f) => f.mimeType?.startsWith("image/"))
          .slice(0, MAX_PHOTOS);
        resetShareIntent();
        if (url) {
          patch((m) => m.kind === "options" && m.menu === "start", {
            chosen: "LINK",
          } as Partial<Msg>);
          sendLink(url);
        } else if (images.length) {
          patch((m) => m.kind === "options" && m.menu === "start", {
            chosen: "IMAGE",
          } as Partial<Msg>);
          sendPhotos(
            images.map((f) => ({ uri: f.path, mimeType: f.mimeType })),
          );
        } else if (shareIntent.text) {
          push({ kind: "text", from: "user", text: shareIntent.text });
          void run("text", {
            kind: "TEXT" as ImportKind,
            text: shareIntent.text,
          });
        }
      } else if (isImportMode(params.mode) && params.resume === "1") {
        void resume(params.mode);
      } else if (isImportMode(params.mode)) {
        choose(params.mode, true); // the step that option leads to, without starting anything
      }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ───── photos ─────
  async function pickPhotos(camera: boolean) {
    setSourceSheet(false);
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      quality: 0.7,
    };
    let res: ImagePicker.ImagePickerResult;
    if (camera) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        toast({
          kind: "error",
          message: "Allow the camera to photograph a recipe.",
        });
        return;
      }
      res = await ImagePicker.launchCameraAsync(opts);
    } else {
      res = await ImagePicker.launchImageLibraryAsync({
        ...opts,
        allowsMultipleSelection: true,
        selectionLimit: room,
      });
    }
    if (res.canceled) return;
    setPhotos((p) =>
      [
        ...p,
        ...res.assets.map((a) => ({ uri: a.uri, mimeType: a.mimeType })),
      ].slice(0, MAX_PHOTOS),
    );
  }

  // ───── render ─────
  const status =
    phase === "working"
      ? "cooking up your recipe…"
      : typing
        ? "typing…"
        : "online";
  const lastAgentAt = msgs.reduce((at, m) => (isAgent(m) ? m.id : at), 0);
  const linkUrl = findLink(link);
  const workingLines = (source: Source) => {
    const step = stepIndex(job?.status);
    return step === 0 ? READING[source] : step === 1 ? WRITING : NUTRITION;
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: CHAT.wallpaper }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={styles.header}>
              <Mascot size={36} avatar />
              <View>
                <Text variant="heading" color="maroonInk">
                  Supermom
                </Text>
                <Text
                  variant="caption"
                  color={status === "online" ? "muted" : "ok"}
                  style={{ fontWeight: "400" }}
                >
                  {status}
                </Text>
              </View>
            </View>
          ),
          headerStyle: { backgroundColor: colors.background },
        }}
      />

      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.thread}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() =>
          scroll.current?.scrollToEnd({ animated: true })
        }
      >
        <View style={styles.dayChip}>
          <Text variant="caption" color="muted">
            Today
          </Text>
        </View>
        {msgs.map((m, i) => {
          const prev = msgs[i - 1];
          const tail = !prev || side(prev) !== side(m);
          const read = m.id < lastAgentAt;
          switch (m.kind) {
            case "text":
              return (
                <TextBubble
                  key={m.id}
                  from={m.from}
                  text={m.text}
                  at={m.at}
                  tail={tail}
                  read={read}
                />
              );
            case "options":
              return (
                <OptionsBubble
                  key={m.id}
                  text={m.text}
                  options={m.options}
                  at={m.at}
                  tail={tail}
                  chosen={m.chosen}
                  onChoose={(id) => onOption(m, id)}
                />
              );
            case "voice":
              return (
                <Bubble key={m.id} from="user" tail={tail}>
                  <VoiceNote
                    uri={m.rec.uri}
                    ms={m.rec.ms}
                    levels={m.rec.levels}
                  />
                  <Meta at={m.at} from="user" read={read} />
                </Bubble>
              );
            case "photos":
              return (
                <Bubble key={m.id} from="user" tail={tail} flush>
                  <PhotoGrid photos={m.photos} />
                  <Meta at={m.at} from="user" read={read} onMedia />
                </Bubble>
              );
            case "link":
              return (
                <Bubble key={m.id} from="user" tail={tail} flush>
                  <LinkPreview url={m.url} />
                  <View
                    style={{
                      paddingHorizontal: spacing.sm,
                      paddingTop: spacing.xs,
                      paddingBottom: 2,
                    }}
                  >
                    <Text
                      color="info"
                      style={{ textDecorationLine: "underline" }}
                    >
                      {m.url}
                    </Text>
                    <Meta at={m.at} from="user" read={read} />
                  </View>
                </Bubble>
              );
            case "linkBox":
              return (
                <Bubble key={m.id} from="agent" tail={tail} wide>
                  <Text>
                    Paste the YouTube video or recipe website link below. In
                    YouTube: Share → Copy link.
                  </Text>
                  {m.sent ? (
                    <View style={[styles.linkBox, { opacity: 0.6 }]}>
                      <Text numberOfLines={1} style={{ flex: 1 }} color="muted">
                        {m.sent}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.linkBox}>
                      <TextInput
                        value={link}
                        onChangeText={setLink}
                        placeholder="https://youtu.be/…"
                        placeholderTextColor={colors.muted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        returnKeyType="send"
                        style={styles.linkInput}
                        onSubmitEditing={() => linkUrl && sendLink(linkUrl)}
                      />
                      {linkUrl ? (
                        <RoundBtn
                          label="Send link"
                          onPress={() => sendLink(linkUrl)}
                          size={36}
                        >
                          <SendHorizontal size={18} color={colors.white} />
                        </RoundBtn>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Paste link"
                          hitSlop={6}
                          style={styles.paste}
                          onPress={async () => {
                            const url = findLink(
                              await Clipboard.getStringAsync(),
                            );
                            if (url) setLink(url);
                            else toast("There’s no link on your clipboard.");
                          }}
                        >
                          <ClipboardPaste size={16} color={colors.maroon} />
                          <Text
                            variant="small"
                            color="maroon"
                            style={{ fontWeight: "700" }}
                          >
                            Paste
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                  <Meta at={m.at} from="agent" />
                </Bubble>
              );
            case "working":
              return <WorkingRow key={m.id} lines={workingLines(m.source)} />;
            case "form":
              return m.recipe || recipe ? (
                <RecipeFormCard
                  key={m.id}
                  recipe={m.recipe ?? recipe!}
                  at={m.at}
                  locked={m.locked}
                  deleted={m.deleted}
                  saving={saving}
                  missing={
                    turn != null
                      ? (((m.recipe ?? recipe)?.missingFields ?? []).filter(
                          Boolean,
                        ) as string[])
                      : []
                  }
                  onReview={() => void review()}
                  onSave={() => void save()}
                  onDelete={() => setConfirmDelete(true)}
                />
              ) : null;
            case "saved":
              return (
                <SavedRecipeCard
                  key={m.id}
                  recipe={m.recipe}
                  at={m.at}
                  onOpen={() =>
                    router.push({
                      pathname: "/recipe/[id]",
                      params: { id: m.recipe.id },
                    })
                  }
                />
              );
          }
        })}
        {typing && <TypingBubble />}
      </ScrollView>

      <View
        style={[
          styles.composer,
          { paddingBottom: Math.max(insets.bottom, spacing.sm) },
        ]}
      >
        {recording ? (
          <VoiceRecorder
            onSend={sendVoice}
            onCancel={() => setRecording(false)}
          />
        ) : phase === "questions" ? (
          <View style={styles.row}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Type your answer"
              placeholderTextColor={colors.muted}
              editable={!typing}
              multiline
              style={styles.input}
            />
            {draft.trim() ? (
              <RoundBtn
                label="Send answer"
                onPress={sendAnswer}
                disabled={typing}
              >
                <SendHorizontal size={22} color={colors.white} />
              </RoundBtn>
            ) : (
              <RoundBtn
                label="Answer with a voice note"
                onPress={() => setRecording(true)}
                disabled={typing}
              >
                <Mic size={22} color={colors.white} />
              </RoundBtn>
            )}
          </View>
        ) : phase === "voice" ? (
          <View style={styles.row}>
            <Pressable
              style={[styles.input, styles.hintPill]}
              onPress={() => setRecording(true)}
            >
              <Text color="muted">Tap the mic and tell me the recipe</Text>
            </Pressable>
            <RoundBtn
              label="Record a voice note"
              onPress={() => setRecording(true)}
            >
              <Mic size={22} color={colors.white} />
            </RoundBtn>
          </View>
        ) : phase === "photos" ? (
          <View style={styles.row}>
            <Pressable
              style={[styles.input, styles.hintPill]}
              onPress={() => setSourceSheet(true)}
            >
              <Text color="muted">Add photos of the recipe</Text>
            </Pressable>
            <RoundBtn label="Add photos" onPress={() => setSourceSheet(true)}>
              <Camera size={22} color={colors.white} />
            </RoundBtn>
          </View>
        ) : (
          <View style={[styles.input, styles.hintPill, styles.disabledPill]}>
            <Text color="muted">
              {phase === "link"
                ? "Paste the link in the box above"
                : phase === "working"
                  ? "Supermom is reading it…"
                  : phase === "photo"
                    ? "Add a photo, or skip"
                    : phase === "review"
                      ? "Review or save the recipe above"
                      : phase === "done"
                        ? "All done!"
                        : "Pick an option above"}
            </Text>
          </View>
        )}
      </View>

      <Sheet
        visible={sourceSheet}
        onClose={() => setSourceSheet(false)}
        title="Add photos"
      >
        <View style={styles.sources}>
          <SourceBtn label="Camera" onPress={() => void pickPhotos(true)}>
            <Camera size={26} color={colors.white} />
          </SourceBtn>
          <SourceBtn label="Gallery" onPress={() => void pickPhotos(false)}>
            <Images size={26} color={colors.white} />
          </SourceBtn>
        </View>
      </Sheet>

      <PhotoPreview
        photos={photos}
        max={MAX_PHOTOS}
        onAdd={() => setSourceSheet(true)}
        onRemove={(uri) => setPhotos((ps) => ps.filter((p) => p.uri !== uri))}
        onClose={() => setPhotos([])}
        onSend={() => sendPhotos(photos)}
      />

      <Sheet
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={recipe ? `Delete "${recipe.title}"?` : "Delete this recipe?"}
      >
        <View style={{ gap: spacing.sm }}>
          <Text color="muted">The draft is removed from your book.</Text>
          <Button
            title="Delete recipe"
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
    </KeyboardAvoidingView>
  );
}

const isAgent = (m: Msg) =>
  m.kind === "options" ||
  m.kind === "linkBox" ||
  m.kind === "form" ||
  m.kind === "saved" ||
  (m.kind === "text" && m.from === "agent");
const side = (m: Msg) =>
  m.kind === "working" ? "working" : isAgent(m) ? "agent" : "user";

function RoundBtn({
  label,
  onPress,
  disabled,
  size = 48,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  size?: number;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.round,
        { width: size, height: size, borderRadius: size / 2 },
        disabled && { opacity: 0.4 },
      ]}
    >
      {children}
    </Pressable>
  );
}

function SourceBtn({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.source}
    >
      <View style={styles.sourceIcon}>{children}</View>
      <Text variant="bodyStrong">{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  thread: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    gap: 3,
  },
  dayChip: {
    alignSelf: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginBottom: spacing.xs,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
  },
  linkBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: 4,
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: colors.orange,
    backgroundColor: colors.cream2,
  },
  linkInput: { ...type.body, flex: 1, color: colors.ink, paddingVertical: 8 },
  paste: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.cream,
  },
  composer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm }, // lines up with the bubbles (8 thread + 8 bubble margin)
  row: { flexDirection: "row", alignItems: "flex-end", gap: spacing.xs },
  input: {
    ...type.body,
    flex: 1,
    color: colors.ink,
    minHeight: 48,
    maxHeight: 120,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  hintPill: { justifyContent: "center" },
  disabledPill: { flex: 0, backgroundColor: "rgba(255,255,255,0.6)" },
  round: {
    backgroundColor: colors.maroon,
    alignItems: "center",
    justifyContent: "center",
  },
  sources: {
    flexDirection: "row",
    justifyContent: "center",
    gap: spacing.xxl,
    paddingVertical: spacing.lg,
  },
  source: { alignItems: "center", gap: spacing.sm },
  sourceIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.maroon,
    alignItems: "center",
    justifyContent: "center",
  },
});
