import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import { fetch } from 'expo/fetch';

import outputs from '../../amplify_outputs.json';
import { db } from './data';
import { findLink, isYouTube } from './imports';
import type { MealItem, MealType } from './meals';
import { videoDetails } from './youtube';

/**
 * Client for the Supermom agent (F5): POST {agentUrl}/chat streams server-sent events (see services/agent/app.py).
 * expo/fetch is used because React Native's own fetch can't read a response body as a stream.
 */

/** The agent's address; its /r/<code> page is also what shared recipe links point to. */
export const agentUrl = ((outputs as { custom?: { agentUrl?: string } }).custom?.agentUrl ?? '').replace(/\/$/, '');

export type RecipeSuggestion = {
  recipeId: string;
  title: string;
  totalTimeMin?: number | null;
  servings?: number | null;
  kcal?: number | null;
  proteinG?: number | null;
  imageKey?: string | null;
  course?: string[] | null;
};
/** Every step of several dishes on the clock (services/agent/schedule.py). Times are minutes from `startAt`. */
export type Timeline = {
  startAt: string;
  readyAt: string;
  totalMin: number;
  lateMin: number; // minutes past the deadline they asked for; 0 if it fits
  dishes: string[];
  lanes: string[]; // "Burner 1", "Paraat", "You"
  people?: string[]; // everyone cooking, "You" first
  items: { dish: number; task: string; lane: number; start: number; end: number; handsOn: boolean; who?: number; tool?: string }[];
};
export type NutritionGap = {
  goalId: string;
  title: string;
  unit: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  current: number;
  target: number;
  remaining: number;
};
export type MealConfirm = {
  date: string;
  mealType: MealType;
  expiresAt: string;
  items: (MealItem & { calories?: number | null })[];
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number };
};
export type KitchenAnswers = {
  cooktop?: string | null;
  burners?: number;
  pressureCooker?: boolean;
  microwave?: boolean;
  oven?: boolean;
  airFryer?: boolean;
  mixer?: boolean;
};
/** Food that looks like several meals. `meals`, once logged, is how much of each item went where. */
export type MealSplit = MealConfirm & { meals?: Partial<Record<MealType, number[]>> };
export type MealsLogged = { date: string; meals: { mealType: MealType; foods: string[]; calories: number }[] };
/** What must be ready before cooking starts. `have`, once answered, is yes or no for each. */
export type Needs = { items: { need: string; time?: string }[]; have?: boolean[] };
/** The kitchen answers a plan depends on. `kitchen` is what they were when asked, then what the cook confirmed. */
export type KitchenCheck = { ask: (keyof KitchenAnswers)[]; kitchen: KitchenAnswers };
export type RecipeSaved = RecipeSuggestion & { ingredients: number; steps: number };

export type CardState = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
export type ChatCard = { type: string; data: unknown; actionId?: string | null; state?: CardState | null };

export type AgentEvent =
  | { event: 'meta'; conversationId: string; title?: string | null; remaining: number }
  | { event: 'text'; delta: string }
  | { event: 'tool_status'; text: string }
  | { event: 'card'; card: ChatCard }
  | { event: 'replace'; text: string } // the guardrail blocked the finished reply
  | { event: 'transcript'; text: string } // what the voice note said
  | { event: 'error'; message: string }
  | { event: 'done'; messageId: string };

/** A failed request before the stream started (not signed in, quota, too long…), with a message to show. */
export class AgentError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The ways in on the Ask tab, one for each big thing Supermom does: each opens a new chat that asks exactly this. */
export const STARTERS = {
  quick: 'What can I cook in 30 minutes?',
  menu: 'Plan dinner for my guests tonight',
  goal: 'What can I eat to get more protein?',
  log: 'Help me log what I ate today',
};

export const agentAvailable = () => Boolean(agentUrl);

/**
 * Sends one message and calls `onEvent` for every event as it arrives. Resolves when the stream ends. Abort with
 * `signal` (leaving the screen): the server keeps what was said so far, marked interrupted.
 */
/** The `voice` param that opens a new chat sending this recording straight away (Home's Ask box). */
export function voiceParam(r: { uri: string; ms: number; levels: number[] }) {
  return JSON.stringify({ uri: r.uri, ms: r.ms, levels: r.levels.slice(-60) });
}

/** A voice note already uploaded with uploadForImport (imports/{identityId}/…). */
export type VoiceAttachment = { key: string; ms: number };

export async function sendChat(
  { text, conversationId, voice }: { text: string; conversationId?: string | null; voice?: VoiceAttachment },
  onEvent: (e: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!agentUrl) throw new AgentError('Supermom is not set up yet. Deploy the backend first.', 0);
  const tokens = (await fetchAuthSession()).tokens;
  const token = tokens?.accessToken?.toString();
  if (!token) throw new AgentError('Sign in to chat with Supermom.', 401);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    Authorization: `Bearer ${token}`,
  };
  // With a voice note, the ID token proves which upload folder is the caller's (services/agent/voice.py).
  if (voice && tokens?.idToken) headers['X-Id-Token'] = tokens.idToken.toString();
  const body: Record<string, unknown> = { text };
  if (conversationId) body.conversationId = conversationId;
  if (voice) body.voice = voice;
  // YouTube shows a video's page to a phone but often not to our server: the recipe may be in the text under it.
  const link = findLink(text);
  const page = link && isYouTube(link) ? await videoDetails(link) : null;
  if (page) body.page = page;
  if (signal?.aborted) return;

  let res;
  try {
    res = await fetch(`${agentUrl}/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (signal?.aborted) return;
    throw new AgentError("Couldn't reach Supermom. Check your connection and try again.", 0);
  }
  if (!res.ok) {
    let message = 'Something went wrong. Please try again.';
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // not JSON
    }
    throw new AgentError(message, res.status);
  }
  if (!res.body) throw new AgentError('Something went wrong. Please try again.', res.status);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const e = parseEvent(block);
        if (e) onEvent(e);
      }
    }
  } catch {
    if (signal?.aborted) return;
    throw new AgentError('The connection dropped. Tap retry to try again.', 0);
  }
}

/** One SSE block ("event: x\ndata: {...}") → an event. Exported for tests. */
export function parseEvent(block: string): AgentEvent | null {
  let name = '';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!name || !data.length) return null;
  try {
    return { event: name, ...JSON.parse(data.join('\n')) } as AgentEvent;
  } catch {
    return null;
  }
}

// ───────────── history (AppSync, owner-only) ─────────────

export type Conversation = { id: string; title: string; lastMessageAt: string };
export type SavedMessage = {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  cards: ChatCard[];
  voice: { key: string; ms: number; transcript: string | null } | null;
  interrupted: boolean;
  at: number;
};

export async function listConversations(): Promise<Conversation[]> {
  const { userId } = await getCurrentUser();
  const res = await db().models.Conversation.conversationsByOwner(
    { ownerId: userId },
    { sortDirection: 'DESC', limit: 50, selectionSet: ['id', 'title', 'lastMessageAt'] },
  );
  if (res.errors?.length) throw new Error(res.errors[0].message);
  return res.data.map((c) => ({ id: c.id, title: c.title || 'New chat', lastMessageAt: c.lastMessageAt }));
}

export async function loadMessages(conversationId: string): Promise<SavedMessage[]> {
  const out: SavedMessage[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await db().models.ChatMessage.messagesByConversation(
      { conversationId },
      {
        sortDirection: 'ASC',
        limit: 100,
        nextToken,
        selectionSet: ['id', 'role', 'content', 'cards.*', 'voice.*', 'interrupted', 'createdAt'],
      },
    );
    if (res.errors?.length) throw new Error(res.errors[0].message);
    for (const m of res.data) {
      if (m.role !== 'USER' && m.role !== 'ASSISTANT') continue;
      out.push({
        id: m.id,
        role: m.role,
        content: m.content ?? '',
        cards: (m.cards ?? []).flatMap((c) =>
          c ? [{ type: c.type as string, data: parseData(c.data), actionId: c.actionId, state: c.state }] : [],
        ),
        voice: m.voice ? { key: m.voice.key, ms: m.voice.ms ?? 0, transcript: m.voice.transcript ?? null } : null,
        interrupted: Boolean(m.interrupted),
        at: m.createdAt ? Date.parse(m.createdAt) : Date.now(),
      });
    }
    nextToken = res.nextToken;
  } while (nextToken && out.length < 500);
  return out;
}

export async function deleteConversation(id: string): Promise<void> {
  const msgs = await db().models.ChatMessage.messagesByConversation(
    { conversationId: id },
    { limit: 500, selectionSet: ['id'] },
  );
  await Promise.all(msgs.data.map((m) => db().models.ChatMessage.delete({ id: m.id })));
  const res = await db().models.Conversation.delete({ id });
  if (res.errors?.length) throw new Error(res.errors[0].message);
}

function parseData(d: unknown): unknown {
  if (typeof d !== 'string') return d;
  try {
    const once = JSON.parse(d);
    return typeof once === 'string' ? JSON.parse(once) : once; // AWSJSON may come back double-encoded
  } catch {
    return d;
  }
}

/** A card's data if it is of this type and looks right; null otherwise (a card from a newer version, say). */
function read<T>(c: ChatCard, type: string, key: keyof T & string): T | null {
  const d = c.data as T | null;
  return c.type === type && d && typeof d === 'object' && d[key] != null ? d : null;
}
export const asRecipe = (c: ChatCard) => read<RecipeSuggestion>(c, 'RECIPE_SUGGESTION', 'recipeId');
export const asTimeline = (c: ChatCard) => read<Timeline>(c, 'COOKING_TIMELINE', 'items');
export const asGap = (c: ChatCard) => read<NutritionGap>(c, 'NUTRITION_GAP', 'target');
export const asMeal = (c: ChatCard) => read<MealConfirm>(c, 'MEAL_LOG_CONFIRM', 'items');
export const asSplit = (c: ChatCard) => read<MealSplit>(c, 'MEAL_SPLIT', 'items');
export const asLogged = (c: ChatCard) => read<MealsLogged>(c, 'MEALS_LOGGED', 'meals');
export const asNeeds = (c: ChatCard) => read<Needs>(c, 'PREREQUISITES', 'items');
export const asKitchen = (c: ChatCard) => read<KitchenCheck>(c, 'KITCHEN_CHECK', 'ask');
/**
 * The cook's own recipe, being added in the background (lib/imports.ts). After they answered its question in the chat, the
 * next card holds which one (`turn`) and what it was.
 */
export type AddRecipe = { jobId: string; turn?: number; question?: string };
export const asAddRecipe = (c: ChatCard) => read<AddRecipe>(c, 'ADD_RECIPE', 'jobId');
export const asSaved = (c: ChatCard) => read<RecipeSaved>(c, 'RECIPE_SAVED', 'recipeId');

/** The cook's answer to a card that waits for them. Only Confirm writes anything. */
export async function answerCard(actionId: string, answer: 'confirm' | 'cancel'): Promise<CardState> {
  return (await post<{ state: CardState }>(`/actions/${encodeURIComponent(actionId)}/${answer}`)).state;
}

/** Logs the food on a MEAL_SPLIT card as the cook shared it out → what went into each meal. */
export async function splitMeals(actionId: string, meals: NonNullable<MealSplit['meals']>): Promise<NonNullable<MealSplit['meals']>> {
  return (await post<{ state: CardState; meals: NonNullable<MealSplit['meals']> }>(`/actions/${encodeURIComponent(actionId)}/confirm`, { meals })).meals;
}

/** Saves which prerequisites the cook has and locks the card. */
export async function answerNeeds(cardId: string, conversationId: string, have: boolean[]): Promise<void> {
  await post(`/needs/${encodeURIComponent(cardId)}`, { conversationId, have });
}

/** Saves what the cook set on a kitchen card to their profile and locks the card → their whole kitchen. */
export async function confirmKitchen(cardId: string, conversationId: string, kitchen: KitchenAnswers): Promise<KitchenAnswers> {
  return (await post<{ state: CardState; kitchen: KitchenAnswers }>(`/kitchen/${encodeURIComponent(cardId)}`, { conversationId, kitchen })).kitchen;
}

async function post<T extends { state: CardState }>(path: string, data?: unknown): Promise<T> {
  const token = (await fetchAuthSession()).tokens?.accessToken?.toString();
  if (!token) throw new AgentError('Sign in to continue.', 401);
  let res;
  try {
    res = await fetch(`${agentUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  } catch {
    throw new AgentError("Couldn't reach Supermom. Check your connection and try again.", 0);
  }
  const body = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
  if (!res.ok || !body.state) throw new AgentError(body.error ?? "That didn't go through. Please try again.", res.status);
  return body as unknown as T;
}
