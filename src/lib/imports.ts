import { uploadData } from 'aws-amplify/storage';

import { db, type Schema } from './data';
import type { Unit } from './recipes';
import { videoDetails } from './youtube';

/**
 * F3 smart import, app side: upload photos or a voice note, start the import, and watch its progress.
 *
 * The backend (services/importer) runs the ImportRecipe state machine and updates the ImportJob as it goes; the
 * app listens with onUpdateImportJob and also re-reads the job every few seconds, so a dropped subscription
 * never leaves the screen stuck.
 */

export type ImportJob = Schema['ImportJob']['type'];
export type ImportStatus = NonNullable<ImportJob['status']>;
export type ImportKind = 'LINK' | 'TEXT' | 'IMAGE' | 'VOICE';
/** The three ways in on the add-recipe chat screen (TEXT stays for things shared from other apps). */
export type ImportMode = 'VOICE' | 'LINK' | 'IMAGE';
export const isImportMode = (m: unknown): m is ImportMode => m === 'VOICE' || m === 'LINK' || m === 'IMAGE';

/** Nothing more happens by itself: finished, or waiting for the cook's reply (NEEDS_INPUT, see replyToImport). */
export const DONE: ImportStatus[] = ['READY', 'NOT_A_RECIPE', 'FAILED', 'NEEDS_INPUT'];

/** The steps shown while an import runs, in order. */
export const STEPS: { status: ImportStatus[]; label: string }[] = [
  { status: ['QUEUED', 'FETCHING', 'TRANSCRIBING'], label: 'Reading the source' },
  { status: ['EXTRACTING'], label: 'Writing out the recipe' },
  { status: ['COMPUTING_NUTRITION'], label: 'Working out nutrition' },
];

export function stepIndex(status: ImportStatus | null | undefined) {
  const i = STEPS.findIndex((s) => status && s.status.includes(status));
  return i < 0 ? 0 : i;
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;

/** The first link in some text ("Watch this https://youtu.be/…"), or null. */
export function findLink(text: string | null | undefined) {
  const m = text?.match(URL_RE);
  return m ? m[0].replace(/[).,!?]+$/, '') : null;
}

export const isYouTube = (url: string) => /(?:youtube\.com|youtu\.be)\//i.test(url);

function errText(errors: readonly { message: string }[] | undefined, fallback: string) {
  return errors?.length ? errors.map((e) => e.message).join('; ') : fallback;
}

/** Uploads local files (photo or recording URIs) to imports/{identityId}/… and returns their S3 keys. */
export async function uploadForImport(files: { uri: string; mimeType?: string | null; ext: string }[]) {
  const keys: string[] = [];
  for (const f of files) {
    const blob = await (await fetch(f.uri)).blob();
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${f.ext}`;
    const { path } = await uploadData({
      path: ({ identityId }) => `imports/${identityId}/${name}`,
      data: blob,
      options: { contentType: f.mimeType ?? undefined },
    }).result;
    keys.push(path);
  }
  return keys;
}

/** startImport found a recipe from the same link (last 30 days) instead of starting: open it, or force. */
export const isDuplicate = (job: ImportJob) => job.id.startsWith('duplicate-');

export async function startImport(input: {
  kind: ImportKind;
  url?: string;
  text?: string;
  s3Keys?: string[];
  force?: boolean;
}) {
  const sourceType =
    input.kind === 'LINK' ? (input.url && isYouTube(input.url) ? 'YOUTUBE' : 'ARTICLE') : input.kind;
  const res = await db().mutations.startImport({
    sourceType,
    url: input.url ?? null,
    text: input.text ?? (sourceType === 'YOUTUBE' && input.url ? await videoDetails(input.url) : null),
    s3Keys: input.s3Keys ?? null,
    force: input.force ?? null,
  });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't start the import."));
  return res.data as ImportJob;
}

/** The job as it is now, or null if it's gone (jobs expire after 7 days). */
export async function getImportJob(id: string) {
  const res = await db().models.ImportJob.get({ id });
  return res.data ?? null;
}

/**
 * Calls `onChange` with every update to the job until it finishes or asks the cook something. Returns a stop
 * function. `answered`: the agent's question just replied to, so a late copy of the job still asking it is ignored.
 */
export function watchImport(jobId: string, onChange: (job: ImportJob) => void, answered = 0) {
  let stopped = false;
  let last = '';
  const emit = (job: ImportJob | null | undefined) => {
    if (stopped || !job) return;
    if (job.status === 'NEEDS_INPUT' && (job.agentTurn ?? 0) <= answered) return;
    const sig = `${job.status}|${job.progressMessage}|${job.recipeId}|${job.agentTurn}`;
    if (sig === last) return;
    last = sig;
    onChange(job);
    if (job.status && DONE.includes(job.status)) stop();
  };
  const sub = db()
    .models.ImportJob.onUpdate({ filter: { id: { eq: jobId } } })
    .subscribe({ next: emit, error: (e) => console.warn('import subscription:', e) });
  const read = () =>
    db()
      .models.ImportJob.get({ id: jobId })
      .then((r) => emit(r.data))
      .catch(() => {});
  read(); // now, so a job that finished while nobody watched (a resumed chat) carries on at once
  const poll = setInterval(read, 4000);
  function stop() {
    stopped = true;
    sub.unsubscribe();
    clearInterval(poll);
  }
  return stop;
}

/** One thing the recipe leaves out, with Supermom's estimate (the job's agentForm). */
export type FormRow = {
  id: string;
  kind: 'amount' | 'servings' | 'text';
  label: string;
  quantity?: number;
  unit?: Unit;
  text?: string;
};
export type FormValue = { id: string; blank?: true; text?: string; quantity?: number; unit?: Unit };

/** The job's form. AWSJSON arrives parsed or as text, depending on whether it came from a read or the subscription. */
export function formRows(raw: unknown): FormRow[] {
  try {
    const rows: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(rows) ? (rows as FormRow[]) : [];
  } catch {
    return [];
  }
}

/** The cook's reply to the add-recipe agent's question `turn` (the job's agentTurn). Then watch the job again. */
export async function replyToImport(input: { jobId: string; turn: number; text?: string; s3Key?: string; values?: FormValue[] }) {
  const res = await db().mutations.replyToImport({
    jobId: input.jobId,
    turn: input.turn,
    text: input.text ?? null,
    s3Key: input.s3Key ?? null,
    values: input.values ? JSON.stringify(input.values) : null,
  });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't send that. Try again."));
  return res.data as ImportJob;
}

export type DraftAnswer = Schema['DraftAnswer']['type'];

/** Answers one of a draft's questions (Recipe.missingFields), typed or as a recording's S3 key. */
export async function answerDraft(input: { recipeId: string; question: string; answer?: string; s3Key?: string }) {
  const res = await db().mutations.answerDraft({
    recipeId: input.recipeId,
    question: input.question,
    answer: input.answer ?? null,
    s3Key: input.s3Key ?? null,
  });
  if (!res.data) throw new Error(errText(res.errors, "Couldn't use that answer. Try again."));
  return res.data as DraftAnswer;
}
