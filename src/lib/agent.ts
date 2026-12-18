import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import { fetch } from 'expo/fetch';

import outputs from '../../amplify_outputs.json';
import { db } from './data';
import type { MealItem, MealType } from './meals';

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
  items: { dish: number; task: string; lane: number; start: number; end: number; handsOn: boolean; tool?: string }[];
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

/** Starters on an empty chat and the Ask tab: the plan's example conversations (§F5). */
export const STARTERS = [
  "I'm running late, I have 30 minutes to cook and eat breakfast. What can I make?",
  "I'm missing my mom's food. It's Sunday, what can I cook for lunch?",
  'Guests are coming in 2 hours. Help me plan a dinner.',
  "I'm short on protein today. What should I eat?",
];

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
export const asSaved = (c: ChatCard) => read<RecipeSaved>(c, 'RECIPE_SAVED', 'recipeId');

/** The cook's answer to a card that waits for them. Only Confirm writes anything. */
export async function answerCard(actionId: string, answer: 'confirm' | 'cancel'): Promise<CardState> {
  const token = (await fetchAuthSession()).tokens?.accessToken?.toString();
  if (!token) throw new AgentError('Sign in to log meals.', 401);
  let res;
  try {
    res = await fetch(`${agentUrl}/actions/${encodeURIComponent(actionId)}/${answer}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new AgentError("Couldn't reach Supermom. Check your connection and try again.", 0);
  }
  const body = (await res.json().catch(() => ({}))) as { state?: CardState; error?: string };
  if (!res.ok || !body.state) throw new AgentError(body.error ?? "That didn't go through. Please try again.", res.status);
  return body.state;
}
