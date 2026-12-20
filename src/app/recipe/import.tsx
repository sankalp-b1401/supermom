import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useShareIntentContext } from 'expo-share-intent';
import { ArrowRight, BookPlus, Camera, CircleCheck, Clipboard as ClipboardIcon, Images, Link2, Mic, Pencil, Ticket } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { VoiceRecorder, type RecorderState, type Recording } from '@/components/chat/Recorder';
import { mmss } from '@/components/chat/VoiceNote';
import { goBack, Pair } from '@/components/Page';
import { CodeSheet } from '@/components/recipes/CodeSheet';
import { Dish } from '@/components/recipes/Dish';
import { GapForm, ImportPage, Listening, MAX_PHOTOS, PhotoPages, Progress, type Photo } from '@/components/recipes/ImportParts';
import { MethodTiles, useMethods, type Method } from '@/components/recipes/Methods';
import {
  Art,
  Button,
  Chip,
  Chips,
  Confirm,
  Disclosure,
  Gingham,
  Input,
  Link,
  Notice,
  RoundButton,
  Sheet,
  Text,
  toast,
} from '@/components/ui';
import { clearSession, loadSession, saveSession } from '@/lib/import-sessions';
import {
  answerDraft,
  findLink,
  getImportJob,
  formRows,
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
  type FormValue,
} from '@/lib/imports';
import { deleteRecipePhoto, pickRecipePhoto, uploadRecipePhoto } from '@/lib/recipe-photos';
import {
  kcalText,
  deleteRecipe,
  fetchRecipe,
  formatMinutes,
  photoChoice,
  prettyFractions,
  refreshNutrition,
  totalTime,
  updateRecipe,
  useCachedRecipe,
  waitForPicture,
  type Recipe,
} from '@/lib/recipes';
import { radii } from '@/theme/tokens';

/*
 * F3 save a recipe. One screen that walks through the ways that need reading: voice, link, photos.
 *   choose     the four ways in (writing it opens the form), and a share code
 *   voice      record it, listen back, send
 *   link       paste a YouTube or website link
 *   photos     up to four pages in reading order (the camera/gallery sheet comes first)
 *   working    the import's own progress, while the backend runs (onUpdateImportJob)
 *   questions  what the source left out, one at a time; the cook picks, types or records the answer. The questions are
 *              on the import job (agentMessage, agentTurn) and there's no recipe until they're done. The earlier
 *              version (IMPORT_AGENT off) creates the recipe first and lists them in missingFields.
 *   photo      a photo of the dish, optional
 *   review     the finished draft: edit it (the full form), or save it as it is
 *   done       saved
 *   failed     why it couldn't be read, with the other ways
 *   duplicate  the link is already in the book
 * Once a source is sent, where it stands is saved on the phone (lib/import-sessions) until the recipe is saved or
 * deleted, or the import fails. Leaving before that leaves a red dot on the button it was started from (Home, the
 * cookbook); tapping it offers to pick it up (`resume=1`: a running import is followed again) or start over (the old
 * draft is deleted). Android "Share → Supermom" lands here with the shared link or photos already sent.
 */

type Phase =
  | 'choose'
  | 'voice'
  | 'link'
  | 'photos'
  | 'working'
  | 'questions'
  | 'photo'
  | 'review'
  | 'done'
  | 'failed'
  | 'duplicate';
type Source = 'voice' | 'youtube' | 'web' | 'photos' | 'text';

/** Between sending a source and saving or deleting the recipe: leaving here can be picked up again. */
const UNFINISHED: Phase[] = ['working', 'questions', 'photo', 'review'];
const MODE_OF: Record<Source, ImportMode | null> = {
  voice: 'VOICE',
  youtube: 'LINK',
  web: 'LINK',
  photos: 'IMAGE',
  text: null, // shared text has no button to come back to
};
const SOURCE_OF: Record<ImportMode, Source> = { VOICE: 'voice', LINK: 'web', IMAGE: 'photos' };
type Stored = {
  phase: Phase;
  questions: string[];
  skipped: string[];
  changed: boolean;
  turn?: number | null;
  source?: Source;
  photo?: PhotoAnswer;
};
/** PROVIDED from the moment they pick a photo, even if it doesn't upload. SKIPPED only by tapping Skip photo. */
type PhotoAnswer = 'SKIPPED' | 'PROVIDED' | null;

const READING: Record<Source, string> = {
  voice: 'Listening to your voice note',
  youtube: 'Opening the video',
  web: 'Opening the page',
  photos: 'Reading your photos',
  text: 'Reading your recipe',
};
const FAILED: Record<Source, string> = {
  voice: 'Couldn’t follow that',
  youtube: 'Video unavailable',
  web: 'Page unavailable',
  photos: 'Couldn’t read that',
  text: 'Couldn’t read that',
};
const SOURCE_LABEL: Record<string, string> = {
  YOUTUBE: 'YouTube',
  ARTICLE: 'Website',
  IMAGE: 'Photos',
  VOICE: 'Voice note',
  TEXT: 'Shared text',
};

const newChatId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const extOf = (mime: string | null | undefined, fallback: string) => {
  const sub = mime?.split('/')[1];
  return sub ? sub.replace('jpeg', 'jpg') : fallback;
};
const recordingFile = (uri: string) => ({ uri, mimeType: 'audio/mp4', ext: uri.split('.').pop() || 'm4a' });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lowerFirst = (s: string) => s[0].toLowerCase() + s.slice(1);
const clean = (xs: (string | null)[] | null | undefined) => (xs ?? []).filter(Boolean) as string[];
const close = () => (router.canDismiss() ? router.dismissTo('/') : router.replace('/'));

export default function ImportRecipeScreen() {
  const params = useLocalSearchParams<{
    mode?: string;
    shared?: string;
    given?: string; // a recipe or a link given to Supermom in the Ask chat
    resume?: string; // "1": bring back the unfinished import for `mode`
  }>();
  const direct = isImportMode(params.mode) ? params.mode : null;
  const [phase, setPhase] = useState<Phase>(direct === 'VOICE' ? 'voice' : direct === 'LINK' ? 'link' : 'choose');
  const [source, setSource] = useState<Source>('web');
  const [job, setJob] = useState<ImportJob | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  // The assistant's question being answered (the job's agentTurn). Null when it didn't run this import.
  const [turn, setTurn] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null); // the last thing it said back, or what went wrong
  const [failure, setFailure] = useState<{ title: string; message: string; retry?: () => void } | null>(null);
  const [duplicate, setDuplicate] = useState<{ url: string; recipe: Recipe | null } | null>(null);
  const [draft, setDraft] = useState(''); // the answer box
  const [choice, setChoice] = useState<string | null>(null); // a suggested answer, picked
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState(false);
  const [linkError, setLinkError] = useState<string>();
  const [recording, setRecording] = useState(false);
  const [sound, setSound] = useState<RecorderState | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sourceSheet, setSourceSheet] = useState(false);
  const [codeSheet, setCodeSheet] = useState(false);
  const [busy, setBusy] = useState(false); // sending an answer or a photo
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false); // answers changed amounts or servings → recalculate nutrition
  const [photoAnswer, setPhotoAnswer] = useState<PhotoAnswer>(null);
  const picture = useCachedRecipe(recipe?.id)?.imageKey ?? recipe?.imageKey; // a made picture arrives after the save
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const methods = useMethods();
  const reviewing = useRef(false);
  // Questions the cook skipped. The draft on the server still lists them, so its `remaining` would bring them back.
  const skipped = useRef(new Set<string>());
  const stopWatch = useRef<(() => void) | null>(null);
  // The saved copy of this import (see the top of the file).
  const chatId = useRef(newChatId());
  const mode = useRef<ImportMode | null>(null); // the button it came from, once a source is sent
  const jobId = useRef<string | null>(null);
  const persisted = useRef(false);

  useEffect(() => () => stopWatch.current?.(), []);

  const fail = useCallback((title: string, message: string, retry?: () => void) => {
    setBusy(false);
    setFailure({ title, message, retry });
    setPhase('failed');
  }, []);

  // ───── the import ─────
  const askNext = useCallback((qs: string[]) => {
    setQuestions(qs);
    setChoice(null);
    setDraft('');
    setPhase(qs.length ? 'questions' : 'photo'); // the last step before the review: a photo of the dish
  }, []);

  const follow = useCallback(
    (id: string, from: Source, answered?: number) => {
      stopWatch.current?.();
      stopWatch.current = watchImport(
        id,
        (j) => {
          setJob(j);
          if (j.status === 'READY' && j.recipeId) {
            stopWatch.current?.();
            fetchRecipe(j.recipeId)
              .then((r) => {
                if (!r) throw new Error('The draft went missing.');
                setRecipe(r);
                setBusy(false);
                if (j.agentTurn != null) {
                  // The assistant has asked everything already; missingFields is what the cook left blank.
                  setTurn(j.agentTurn);
                  setNote(j.agentMessage ?? null);
                  askNext([]);
                } else askNext(clean(r.missingFields));
              })
              .catch((e) => fail('Draft unavailable', errText(e), () => follow(id, from, answered)));
          } else if (j.status === 'NEEDS_INPUT') {
            stopWatch.current?.();
            setBusy(false);
            setNote(null);
            setTurn(j.agentTurn ?? 0);
            askNext([j.agentMessage || 'Could you tell me a bit more?']);
          } else if (j.status === 'NOT_A_RECIPE' || j.status === 'FAILED') {
            stopWatch.current?.();
            fail(
              // Once the assistant has asked something, the only way to end here is the cook calling it off.
              j.status === 'FAILED' ? FAILED[from] : answered != null ? 'Stopped' : 'No recipe found',
              j.error || j.progressMessage || 'Try again, or choose another way to add the recipe.',
            );
          }
        },
        answered,
      );
    },
    [askNext, fail],
  );

  async function run(from: Source, input: Parameters<typeof startImport>[0], upload?: () => Promise<string[]>) {
    // A new import now belongs to its button (it replaces any older unfinished one there).
    mode.current = MODE_OF[from];
    jobId.current = null;
    stopWatch.current?.();
    setSource(from);
    setRecipe(null);
    setJob(null);
    setTurn(null);
    setNote(null);
    setFailure(null);
    setPhase('working');
    try {
      const s3Keys = upload ? await upload() : undefined;
      const started = await startImport({ ...input, s3Keys });
      if (isDuplicate(started)) {
        const r = started.recipeId ? await fetchRecipe(started.recipeId).catch(() => null) : null;
        setJob(started);
        setDuplicate({ url: input.url ?? '', recipe: r });
        setPhase('duplicate');
        return;
      }
      setJob(started);
      jobId.current = started.id;
      follow(started.id, from);
    } catch (e) {
      fail('Couldn’t send it', errText(e), () => void run(from, input, upload));
    }
  }

  // ───── the ways in ─────
  const sendLink = (url: string, force = false) => void run(isYouTube(url) ? 'youtube' : 'web', { kind: 'LINK', url, force });
  const sendPhotos = (ps: Photo[]) =>
    void run('photos', { kind: 'IMAGE' }, () => uploadForImport(ps.map((p) => ({ ...p, ext: extOf(p.mimeType, 'jpg') }))));
  const sendVoice = (rec: Recording) => {
    setRecording(false);
    setSound(null);
    if (phase === 'questions') void answer({ uri: rec.uri });
    else void run('voice', { kind: 'VOICE' }, () => uploadForImport([recordingFile(rec.uri)]));
  };

  const offerClipboard = useCallback(() => {
    Clipboard.getStringAsync()
      .then((s) => {
        const url = findLink(s);
        if (!url) return;
        setLink((d) => {
          if (d) return d;
          setPasted(true);
          return url;
        });
      })
      .catch(() => {});
  }, []);

  /** `pages`: the photos picked so far. Pass [] right after a restart, which hasn't reached this render yet. */
  const choose = (m: Method, pages: Photo[] = photos) => {
    if (m === 'FORM') return router.push('/recipe/edit');
    if (methods.unfinished[m]) return void methods.open(m);
    setFailure(null);
    if (m === 'VOICE') setPhase('voice');
    else if (m === 'LINK') {
      setPhase('link');
      offerClipboard();
    } else if (pages.length) setPhase('photos');
    else setSourceSheet(true);
  };

  const readLink = () => {
    const url = findLink(link);
    if (url) sendLink(url);
    else setLinkError('Paste the whole link, starting with https://');
  };

  // ───── the saved copy ─────
  // Written on every change while unfinished; removed once the import is finished (saved, deleted, failed).
  useEffect(() => {
    const m = mode.current;
    if (!m) return;
    if (UNFINISHED.includes(phase)) {
      const asking = phase === 'questions' && turn != null; // the assistant asks before there is a recipe
      if (phase !== 'working' && !asking && !recipe) return; // still loading the draft
      persisted.current = true;
      void saveSession({
        chatId: chatId.current,
        mode: m,
        jobId: jobId.current,
        recipeId: recipe?.id ?? null,
        savedAt: Date.now(),
        state: { phase, questions, skipped: [...skipped.current], changed, turn, source, photo: photoAnswer } satisfies Stored,
      });
    } else if (persisted.current) {
      persisted.current = false;
      void clearSession(m, chatId.current);
    }
  }, [phase, questions, changed, recipe, job, turn, source, photoAnswer]);

  /** Pick up the unfinished import for this button, as it was. */
  async function resume(m: ImportMode) {
    const s = await loadSession(m);
    if (!s) {
      if (m === 'IMAGE') setSourceSheet(true);
      return;
    }
    const st = s.state as Stored;
    const from = st.source ?? SOURCE_OF[m];
    chatId.current = s.chatId;
    mode.current = m;
    jobId.current = s.jobId ?? null;
    persisted.current = true;
    skipped.current = new Set(st.skipped);
    setPhotoAnswer(st.photo ?? null);
    setSource(from);
    setChanged(st.changed);
    setQuestions(st.questions);
    setTurn(st.turn ?? null);
    const gone = (message: string) => fail('Let’s start again', message);
    if (st.phase === 'working' || (st.phase === 'questions' && st.turn != null)) {
      setPhase('working');
      if (!s.jobId) return gone('That one didn’t finish sending.');
      const j = await getImportJob(s.jobId).catch(() => null);
      if (!j) return gone('That import has expired.');
      setJob(j);
      // Reads the job straight away: if it finished or asked something meanwhile, this carries on from there. A question
      // still waiting for its answer is asked again.
      const open = st.phase === 'questions' && j.status === 'NEEDS_INPUT';
      follow(j.id, from, open ? undefined : (st.turn ?? undefined));
      return;
    }
    const r = s.recipeId ? await fetchRecipe(s.recipeId).catch(() => null) : null;
    if (!r) return gone('That draft isn’t in your book any more.');
    setRecipe(r);
    if (r.status === 'SAVED') return setPhase('done');
    if (st.phase === 'questions') {
      // An answer may have landed after they left: ask what is still open.
      askNext(clean(r.missingFields).filter((q) => !skipped.current.has(q)));
    } else setPhase(st.phase);
  }

  const restart = () => {
    stopWatch.current?.();
    setJob(null);
    setRecipe(null);
    setQuestions([]);
    setTurn(null);
    setNote(null);
    setFailure(null);
    setDuplicate(null);
    setDraft('');
    setChoice(null);
    setLink('');
    setPasted(false);
    setPhotos([]);
    setBusy(false);
    setChanged(false);
    setPhotoAnswer(null);
    setRecording(false);
    skipped.current.clear();
    mode.current = null;
    jobId.current = null;
    persisted.current = false;
    chatId.current = newChatId();
    setPhase('choose');
  };

  // ───── answers ─────
  /** Replies to the assistant; what it does with the answer arrives on the job. */
  async function reply(a: { text?: string; uri?: string; values?: FormValue[] }) {
    const id = jobId.current;
    if (!id || turn == null) return;
    setBusy(true);
    setNote(null);
    try {
      const s3Key = a.uri ? (await uploadForImport([recordingFile(a.uri)]))[0] : undefined;
      await replyToImport({ jobId: id, turn, text: a.text, s3Key, values: a.values });
    } catch (e) {
      // It may have arrived even though the answer to us didn't.
      const j = await getImportJob(id).catch(() => null);
      if (!j || (j.status === 'NEEDS_INPUT' && j.agentTurn === turn)) {
        setNote(errText(e));
        setBusy(false);
        return;
      }
    }
    setPhase('working');
    follow(id, source, turn);
  }
  async function answer(a: { text?: string; uri?: string }) {
    if (turn != null) return reply(a);
    if (!recipe || !questions.length) return;
    setBusy(true);
    setNote(null);
    try {
      const s3Key = a.uri ? (await uploadForImport([recordingFile(a.uri)]))[0] : undefined;
      const res = await answerDraft({ recipeId: recipe.id, question: questions[0], answer: a.text, s3Key });
      setNote(res.reply);
      if (!res.answered) return; // it asked again; the same question stays open
      setChanged(true);
      const r = await fetchRecipe(recipe.id);
      if (r) setRecipe(r);
      askNext(clean(res.remaining).filter((q) => !skipped.current.has(q)));
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const sendAnswer = () => {
    const text = draft.trim() || choice;
    if (text && !busy) void answer({ text });
  };
  const skip = () => {
    skipped.current.add(questions[0]);
    setNote(null);
    askNext(questions.slice(1));
  };

  // ───── photo, review, save ─────
  async function addPhoto(camera: boolean) {
    if (!recipe) return;
    const photo = await pickRecipePhoto(camera);
    if (!photo) return; // cancelled: let them choose again
    setPhotoAnswer('PROVIDED');
    setBusy(true);
    try {
      const imageKey = await uploadRecipePhoto(photo);
      await updateRecipe(recipe.id, { imageKey, ...photoChoice('PROVIDED') });
      setRecipe({ ...recipe, imageKey });
      setNote(null);
      setPhase('review');
    } catch (e) {
      toast({ kind: 'error', message: `The photo wasn’t added. ${errText(e)}` });
    } finally {
      setBusy(false);
    }
  }
  const finish = useCallback((r: Recipe) => {
    setRecipe(r);
    setPhase('done');
  }, []);
  async function save() {
    if (!recipe) return;
    setSaving(true);
    try {
      await updateRecipe(recipe.id, { status: 'SAVED', missingFields: [], ...photoChoice(photoAnswer) });
      if (photoAnswer === 'SKIPPED') void waitForPicture(recipe.id);
      if (changed) void refreshNutrition(recipe.id);
      finish({ ...recipe, status: 'SAVED', missingFields: [] });
    } catch (e) {
      toast({ kind: 'error', message: errText(e) });
    } finally {
      setSaving(false);
    }
  }
  async function review() {
    if (!recipe) return;
    if (changed) void refreshNutrition(recipe.id);
    if (turn == null && questions.length !== clean(recipe.missingFields).length)
      await updateRecipe(recipe.id, { missingFields: questions }).catch(() => {});
    reviewing.current = true;
    router.push({ pathname: '/recipe/edit', params: { id: recipe.id, ...(photoAnswer === 'SKIPPED' && { photo: 'skipped' }) } });
  }
  // Back from the form: saved there → saved; backed out → stay on the review; deleted there → start again.
  useFocusEffect(
    useCallback(() => {
      if (!reviewing.current || !recipe) return;
      reviewing.current = false;
      void fetchRecipe(recipe.id).then((r) => {
        if (!r) restart();
        else if (r.status === 'SAVED') finish(r);
        else setRecipe(r);
      });
    }, [recipe, finish]),
  );
  async function removeDraft() {
    if (!recipe) return;
    setDeleting(true);
    try {
      await deleteRecipe(recipe.id);
      deleteRecipePhoto(recipe.imageKey);
      if (mode.current) void clearSession(mode.current, chatId.current);
      setConfirmDelete(false);
      restart();
      toast({ kind: 'success', message: 'Draft deleted' });
    } catch (e) {
      toast({ kind: 'error', message: errText(e) });
    } finally {
      setDeleting(false);
    }
  }

  // ───── arriving: a shortcut from Home (voice / photo / link), an unfinished one, or Share → Supermom ─────
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();
  useEffect(() => {
    // Deferred a tick so StrictMode's second mount doesn't run it twice.
    const t = setTimeout(() => {
      if (params.shared && hasShareIntent) {
        const url = shareIntent.webUrl ?? findLink(shareIntent.text);
        const images = (shareIntent.files ?? []).filter((f) => f.mimeType?.startsWith('image/')).slice(0, MAX_PHOTOS);
        resetShareIntent();
        if (url) sendLink(url);
        else if (images.length) sendPhotos(images.map((f) => ({ uri: f.path, mimeType: f.mimeType })));
        else if (shareIntent.text) void run('text', { kind: 'TEXT' as ImportKind, text: shareIntent.text });
      } else if (params.given) {
        const url = findLink(params.given);
        if (url) sendLink(url);
        else void run('text', { kind: 'TEXT' as ImportKind, text: params.given });
      } else if (direct && params.resume === '1') void resume(direct);
      else if (direct === 'LINK') offerClipboard();
      else if (direct === 'IMAGE') setSourceSheet(true);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ───── photos of the pages ─────
  async function pickPhotos(camera: boolean) {
    setSourceSheet(false);
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
    let res: ImagePicker.ImagePickerResult;
    if (camera) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return toast({ kind: 'error', message: 'Allow the camera to photograph a recipe.' });
      res = await ImagePicker.launchCameraAsync(opts);
    } else {
      res = await ImagePicker.launchImageLibraryAsync({ ...opts, allowsMultipleSelection: true, selectionLimit: room });
    }
    if (res.canceled) return;
    setPhotos((p) => [...p, ...res.assets.map((a) => ({ uri: a.uri, mimeType: a.mimeType }))].slice(0, MAX_PHOTOS));
    setPhase('photos');
  }

  // ───── back ─────
  /** One step back inside this screen, if there is one. */
  const stepBack = () => {
    if (recording) {
      setRecording(false);
      setSound(null);
    } else if (phase === 'photo' && note) setNote(null);
    else if (phase === 'review') setPhase('photo');
    else if (phase === 'photos' || ((phase === 'voice' || phase === 'link') && !direct)) setPhase('choose');
    else if (phase === 'failed' || phase === 'duplicate') restart();
    else return false;
    return true;
  };
  const back = () => {
    if (!stepBack()) goBack();
  };
  const latest = useRef(stepBack);
  useEffect(() => {
    latest.current = stepBack;
  });
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => latest.current());
      return () => sub.remove();
    }, []),
  );

  // ───── render ─────
  const page = { onBack: back, onClose: close };
  const facts = recipe
    ? [SOURCE_LABEL[recipe.source?.type ?? ''] ?? null, formatMinutes(totalTime(recipe))].filter(Boolean).join(' · ')
    : '';
  const head = recipe && (
    <View style={styles.head}>
      <Dish title={recipe.title} imageKey={recipe.imageKey} size={68} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="bodyStrong">{recipe.title}</Text>
        <Text variant="small" color="muted">
          {facts}
        </Text>
      </View>
    </View>
  );
  const recorder = (
      <VoiceRecorder
        onSend={sendVoice}
        onState={setSound}
        onCancel={() => {
          setRecording(false);
          setSound(null);
        }}
      />
  );

  let view: React.ReactNode;
  switch (phase) {
    case 'choose':
      view = (
        <ImportPage {...page} stage={1} title="Where’s the recipe?">
          <MethodTiles onPick={choose} unfinished={methods.unfinished} />
          <Button title="Enter a share code" variant="secondary" icon={Ticket} fullWidth onPress={() => setCodeSheet(true)} />
        </ImportPage>
      );
      break;
    case 'voice':
      view = (
        <ImportPage
          {...page}
          stage={1}
          title={!recording ? 'Tell me the recipe' : sound?.done ? 'Listen back' : sound && !sound.on ? 'Paused' : 'I’m listening…'}
          footer={
            recording ? recorder : <Button title="Start recording" icon={Mic} fullWidth onPress={() => setRecording(true)} />
          }>
          <Listening on={recording && !!sound?.on} />
          <Text variant="display" align="center" accessibilityElementsHidden>
            {mmss(sound?.ms ?? 0).padStart(5, '0')}
          </Text>
          <Text color="muted" align="center">
            Start with the dish name, then the ingredients and steps. Hinglish works too.
          </Text>
        </ImportPage>
      );
      break;
    case 'link':
      view = (
        <ImportPage
          {...page}
          stage={1}
          title="Import a link"
          footer={<Button title="Read recipe" icon={ArrowRight} fullWidth disabled={!link.trim()} onPress={readLink} />}>
          <Art name="book" size={170} style={{ alignSelf: 'center' }} />
          <Input
            label="YouTube or recipe website"
            icon={Link2}
            value={link}
            onChangeText={(t) => {
              setLink(t);
              setPasted(false);
              setLinkError(undefined);
            }}
            error={linkError}
            placeholder="https://youtu.be/…"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={readLink}
          />
          {pasted && <Notice icon={ClipboardIcon}>Copied link detected. You can edit it before importing.</Notice>}
        </ImportPage>
      );
      break;
    case 'photos':
      view = (
        <PhotoPages
          photos={photos}
          onBack={back}
          onAdd={() => setSourceSheet(true)}
          onRemove={(uri) => {
            const left = photos.filter((p) => p.uri !== uri);
            setPhotos(left);
            if (!left.length) setPhase('choose');
          }}
          onRead={() => sendPhotos(photos)}
        />
      );
      break;
    case 'working':
      view = (
        <ImportPage
          {...page}
          stage={2}
          title={turn != null ? 'Adding your answer' : 'Reading your recipe'}
          footer={<Button title="Return home" variant="secondary" fullWidth onPress={close} />}>
          <Art name="cooker" size={172} style={{ alignSelf: 'center' }} />
          <Progress
            rows={[turn != null ? 'Reading your answer' : READING[source], 'Writing out the recipe', 'Working out nutrition']}
            at={stepIndex(job?.status)}
          />
          {mode.current && <Text color="muted">Leave any time. Your draft will be in Recipes.</Text>}
        </ImportPage>
      );
      break;
    case 'questions': {
      const rows = turn != null ? formRows(job?.agentForm) : [];
      const quick = turn != null && !rows.length ? clean(job?.quickReplies) : [];
      const typing = !!draft.trim();
      view = (
        <ImportPage
          {...page}
          stage={2}
          title={questions[0] ?? ''}
          footer={
            recording ? (
              recorder
            ) : rows.length && !typing ? undefined : (
              <>
                <Button title="Continue" icon={ArrowRight} fullWidth loading={busy} disabled={!draft.trim() && !choice} onPress={sendAnswer} />
                {turn == null && <Link title="Skip this one" disabled={busy} onPress={skip} />}
              </>
            )
          }>
          {rows.length ? (
            <GapForm key={turn} rows={rows} busy={busy} onSubmit={(values) => void reply({ values })} />
          ) : (
            <Dish title={recipe?.title ?? ''} imageKey={recipe?.imageKey} size={138} style={{ alignSelf: 'center' }} />
          )}
          {!rows.length && (
          <Text color="muted" align="center">
            {recipe
              ? `${questions.length === 1 ? 'One missing detail' : `${questions.length} missing details`} for ${lowerFirst(recipe.title)}.`
              : 'The recipe doesn’t say. A rough answer is fine.'}
          </Text>
          )}
          {note && <Notice>{note}</Notice>}
          {quick.length > 0 && (
            <Chips style={{ justifyContent: 'center' }}>
              {quick.map((q) => (
                <Chip
                  key={q}
                  grow
                  label={q}
                  selected={choice === q}
                  disabled={busy}
                  onPress={() => {
                    setChoice(choice === q ? null : q);
                    setDraft('');
                  }}
                />
              ))}
            </Chips>
          )}
          <Input
            label={quick.length || rows.length ? 'Or say it your way' : 'Your answer'}
            value={draft}
            onChangeText={(t) => {
              setDraft(t);
              setChoice(null);
            }}
            editable={!busy}
            placeholder={rows.length ? 'e.g. 3 tbsp oil, for 4 people' : turn != null ? 'Type or say your answer' : 'e.g. 3 tablespoons'}
            multiline
            style={{ minHeight: 48, paddingTop: 14 }}
            right={
              <RoundButton icon={Mic} tone="plain" label="Answer with a voice note" disabled={busy || recording} onPress={() => setRecording(true)} />
            }
          />
        </ImportPage>
      );
      break;
    }
    case 'photo':
      view = (
        <ImportPage
          {...page}
          stage={2}
          title="Add a cover photo"
          footer={
            <>
              <Pair>
                <Button title="Camera" variant="secondary" icon={Camera} grow disabled={busy} onPress={() => void addPhoto(true)} />
                <Button title="Gallery" variant="secondary" icon={Images} grow disabled={busy} onPress={() => void addPhoto(false)} />
              </Pair>
              <Link
                title={recipe?.imageKey ? 'Keep this photo' : 'Skip photo'}
                disabled={busy}
                onPress={() => {
                  setNote(null);
                  setPhotoAnswer((was) => (recipe?.imageKey ? 'PROVIDED' : (was ?? 'SKIPPED')));
                  setPhase('review');
                }}
              />
            </>
          }>
          <View style={styles.place}>
            <Gingham />
            <Art name="bowls" size={144} />
            <Text variant="small" color="muted">
              {busy ? 'Adding your photo…' : 'Optional'}
            </Text>
          </View>
          {head}
          {note && <Notice icon={CircleCheck}>{note}</Notice>}
        </ImportPage>
      );
      break;
    case 'review': {
      const missing = turn != null ? clean(recipe?.missingFields) : [];
      const lines = (recipe?.ingredients ?? []).filter((l) => !!l);
      const steps = (recipe?.steps ?? []).filter((s) => !!s).sort((a, b) => a.order - b.order);
      view = (
        <ImportPage
          {...page}
          stage={3}
          title="Ready to review"
          footer={
            <>
              <Button title="Review & edit" variant="secondary" icon={Pencil} fullWidth disabled={saving} onPress={() => void review()} />
              <Button title="Save recipe" icon={BookPlus} fullWidth loading={saving} onPress={() => void save()} />
            </>
          }>
          {head}
          {missing.length > 0 && (
            <Notice>{missing.length === 1 ? `Still to check: ${lowerFirst(missing[0])}.` : `Still to check:\n${missing.map((m) => `• ${m}`).join('\n')}`}</Notice>
          )}
          <Disclosure title={`${lines.length} ingredient${lines.length === 1 ? '' : 's'}`}>
            {lines.map((l, i) => (
              <Text key={i}>{prettyFractions(l.raw)}</Text>
            ))}
          </Disclosure>
          <Disclosure title={`${steps.length} step${steps.length === 1 ? '' : 's'}`}>
            {steps.map((s, i) => (
              <Text key={i} color="muted">
                {i + 1}. {s.text}
              </Text>
            ))}
          </Disclosure>
          <Link title="Delete draft" color="danger" disabled={saving} onPress={() => setConfirmDelete(true)} />
        </ImportPage>
      );
      break;
    }
    case 'done':
      view = recipe && (
        <ImportPage
          stage={4}
          onBack={goBack}
          onClose={close}
          title="In your recipe book"
          footer={
            <>
              <Button
                title="View recipe"
                fullWidth
                onPress={() => router.replace({ pathname: '/recipe/[id]', params: { id: recipe.id } })}
              />
              <Link title="Save another recipe" onPress={restart} />
            </>
          }>
          <Dish title={recipe.title} imageKey={picture} size={216} shadow="hero" style={{ alignSelf: 'center' }} />
          <View style={{ gap: 2 }}>
            <Text variant="heading" align="center">
              {recipe.title}
            </Text>
            <Text color="muted" align="center">
              {[
                formatMinutes(totalTime(recipe)),
                `${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}`,
                kcalText(recipe),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        </ImportPage>
      );
      break;
    case 'failed':
      view = failure && (
        <ImportPage {...page} stage={1} title={failure.title}>
          <Art name="cooker" size={104} style={{ alignSelf: 'center' }} />
          <Text color="muted" align="center">
            {failure.message}
          </Text>
          {failure.retry ? (
            <Button title="Try again" fullWidth onPress={failure.retry} />
          ) : (
            failure.title !== 'Stopped' &&
            (source === 'photos' || source === 'voice') && (
              <Button
                title={source === 'voice' ? 'Record again' : 'Try another photo'}
                icon={source === 'voice' ? Mic : Camera}
                fullWidth
                onPress={() => {
                  restart();
                  choose(source === 'voice' ? 'VOICE' : 'IMAGE', []);
                }}
              />
            )
          )}
          <MethodTiles
            onPick={(m) => {
              restart();
              choose(m, []);
            }}
            unfinished={methods.unfinished}
          />
        </ImportPage>
      );
      break;
    case 'duplicate':
      view = duplicate && (
        <ImportPage
          {...page}
          stage={2}
          title="Already in your book"
          footer={
            <>
              <Button
                title="Open existing recipe"
                fullWidth
                disabled={!job?.recipeId}
                onPress={() => job?.recipeId && router.push({ pathname: '/recipe/[id]', params: { id: job.recipeId } })}
              />
              <Link title="Import a separate copy" onPress={() => sendLink(duplicate.url, true)} />
            </>
          }>
          <Dish
            title={duplicate.recipe?.title ?? ''}
            imageKey={duplicate.recipe?.imageKey}
            size={194}
            shadow="hero"
            style={{ alignSelf: 'center' }}
          />
          <View style={{ gap: 2 }}>
            {duplicate.recipe && (
              <Text variant="heading" align="center">
                {duplicate.recipe.title}
              </Text>
            )}
            <Text color="muted" align="center">
              {duplicate.recipe?.creator && duplicate.recipe.creator.type !== 'SELF'
                ? `This link matches a recipe from ${duplicate.recipe.creator.name}.`
                : 'You already saved a recipe from this link.'}
            </Text>
          </View>
        </ImportPage>
      );
      break;
  }

  return (
    <View style={{ flex: 1 }}>
      {view}
      <Sheet
        visible={sourceSheet}
        onClose={() => {
          setSourceSheet(false);
          if (direct === 'IMAGE' && phase === 'choose' && !photos.length) goBack(); // nothing chosen: back to where they were
        }}
        title="Scan recipe pages"
        footer={
          <>
            <Button title="Take a photo" icon={Camera} fullWidth onPress={() => void pickPhotos(true)} />
            <Button title="Choose from gallery" variant="secondary" icon={Images} fullWidth onPress={() => void pickPhotos(false)} />
          </>
        }>
        <View style={styles.head}>
          <Art name="book" size={96} />
          <Text color="muted" style={{ flex: 1 }}>
            Add up to four photos in reading order. Keep the full page in the frame.
          </Text>
        </View>
      </Sheet>
      <CodeSheet visible={codeSheet} onClose={() => setCodeSheet(false)} />
      {methods.sheet}
      <Confirm
        visible={confirmDelete}
        title="Delete draft?"
        message={`${recipe?.title ?? 'This recipe'} will be removed from your drafts.`}
        keep="Keep draft"
        action="Delete draft"
        busy={deleting}
        onKeep={() => setConfirmDelete(false)}
        onConfirm={() => void removeDraft()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  place: { overflow: 'hidden', borderRadius: radii.panel, alignItems: 'center', paddingVertical: 26, gap: 6 },
});
