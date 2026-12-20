import { useLocalSearchParams } from 'expo-router';
import { ArrowUp, Mic, RotateCcw, SquarePen } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';

import { ComposerAction, ComposerBar } from '@/components/AskBox';
import { Bubble } from '@/components/chat/Bubble';
import { ChatCards } from '@/components/chat/ChatCards';
import { Markdown } from '@/components/chat/Markdown';
import { VoiceRecorder, type Recording } from '@/components/chat/Recorder';
import { Thinking } from '@/components/chat/Thinking';
import { VoiceNote } from '@/components/chat/VoiceNote';
import { Page, TopBar } from '@/components/Page';
import { Blank, Link, Recovery, Rise, RoundButton, Skeleton, Text, textStyle } from '@/components/ui';
import { AgentError, asAddRecipe, asKitchen, asMeal, asNeeds, asSplit, type CardState, loadMessages, sendChat, type ChatCard, type VoiceAttachment } from '@/lib/agent';
import { uploadForImport } from '@/lib/imports';
import { useSignedUrl } from '@/lib/recipe-photos';
import { colors, fonts } from '@/theme/tokens';

type Msg = {
  key: string;
  from: "user" | "agent";
  text: string;
  cards: ChatCard[];
  at: number;
  interrupted?: boolean;
  /** A voice note: the local recording (just sent) or its stored key (from history), and what it said. */
  voice?: {
    uri?: string;
    key?: string;
    ms: number;
    levels?: number[];
    transcript?: string | null;
  };
  /** A failed send: the message to show and, when it makes sense, what to send again. */
  error?: { message: string; retry?: Resend };
};
type Resend = { text: string; voice?: VoiceAttachment };

let seq = 0;
const nextKey = () => `m${++seq}`;

const recordingFile = (uri: string) => ({
  uri,
  mimeType: "audio/mp4",
  ext: uri.split(".").pop() || "m4a",
});

/**
 * Chat with Supermom (F5, P3-3). `id` is a conversation id, or "new" (`title` comes with one from the list). `q` sends a
 * first message straight away (the tiles on the Ask tab); `voice` (see voiceParam) sends a voice note straight away. The
 * reply streams in: the pot being stirred, with what Supermom is checking, then the text as it's written, then the cards.
 */
export default function ChatScreen() {
  const params = useLocalSearchParams<{
    id: string;
    title?: string;
    q?: string;
    voice?: string;
    focus?: string; // "1": open with the keyboard up (the Ask bar)
  }>();
  const [cid, setCid] = useState<string | null>(params.id && params.id !== 'new' ? params.id : null);
  const [title, setTitle] = useState(params.title ?? '');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(Boolean(cid));
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null); // the tool status line
  const [remaining, setRemaining] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const input = useRef<TextInputInstance>(null);
  const abort = useRef<AbortController | null>(null);
  const cidRef = useRef(cid);
  const started = useRef(false);
  const chat = useRef(0); // goes up when they start a new chat here
  // Follow the reply as it grows, unless they scrolled up to read. `until` covers a chat that has just been opened.
  const follow = useRef({ atEnd: true, until: 0 });

  useEffect(() => () => abort.current?.abort(), []);

  // Load an existing conversation.
  useEffect(() => {
    if (!params.id || params.id === 'new') return;
    let live = true;
    loadMessages(params.id)
      .then((saved) => {
        if (!live) return;
        follow.current = { atEnd: true, until: Date.now() + 1500 };
        setMsgs(
          saved.map((m) => ({
            key: m.id,
            from: m.role === 'USER' ? 'user' : 'agent',
            text: m.content,
            cards: m.cards,
            voice: m.voice ?? undefined,
            at: m.at,
            interrupted: m.interrupted,
          })),
        );
      })
      .catch(() => live && setLoadError(true))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [params.id, attempt]);

  const send = useCallback(
    async (
      raw: string,
      {
        echo = true,
        voice,
        voiceMsg,
      }: { echo?: boolean; voice?: VoiceAttachment; voiceMsg?: string } = {},
    ) => {
      const text = raw.trim();
      if (!text && !voice) return;
      setDraft("");
      setBusy(true);
      setStatus(null);
      const replyKey = nextKey();
      setMsgs((ms) => [
        ...ms.flatMap((m) =>
          !m.error ? [m] : m.text ? [{ ...m, error: undefined }] : [],
        ),
        ...(echo
          ? [
              {
                key: nextKey(),
                from: "user" as const,
                text,
                cards: [],
                at: Date.now(),
              },
            ]
          : []),
      ]);
      // The reply bubble appears with the first text or card, so the stirring pot shows until then.
      const upsert = (change: (m: Msg) => Msg) =>
        setMsgs((ms) => {
          const i = ms.findIndex((m) => m.key === replyKey);
          if (i < 0)
            return [
              ...ms,
              change({
                key: replyKey,
                from: "agent",
                text: "",
                cards: [],
                at: Date.now(),
              }),
            ];
          const copy = ms.slice();
          copy[i] = change(copy[i]);
          return copy;
        });

      const ctrl = new AbortController();
      abort.current = ctrl;
      try {
        await sendChat(
          { text, conversationId: cidRef.current, voice },
          (e) => {
            if (ctrl.signal.aborted) return; // they moved on to a new chat
            switch (e.event) {
              case "meta":
                cidRef.current = e.conversationId;
                setCid(e.conversationId);
                setRemaining(e.remaining);
                if (e.title) setTitle(e.title);
                break;
              case "tool_status":
                setStatus(e.text);
                break;
              case "transcript":
                setMsgs((ms) =>
                  ms.map((m) =>
                    m.key === voiceMsg && m.voice
                      ? { ...m, voice: { ...m.voice, transcript: e.text } }
                      : m,
                  ),
                );
                break;
              case "text":
                setStatus(null);
                upsert((m) => ({ ...m, text: m.text + e.delta }));
                break;
              case "replace":
                upsert((m) => ({ ...m, text: e.text, cards: [] }));
                break;
              case "card":
                upsert((m) => ({ ...m, cards: [...m.cards, e.card] }));
                break;
              case "error":
                upsert((m) => ({
                  ...m,
                  interrupted: !!m.text,
                  error: { message: e.message, retry: { text, voice } },
                }));
                break;
              case "done":
                break;
            }
          },
          ctrl.signal,
        );
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const message =
          err instanceof Error
            ? err.message
            : "Something went wrong. Please try again.";
        const status = err instanceof AgentError ? err.status : 0;
        // Nothing was saved for these, so the text goes back in the box; the others can simply be retried.
        if (status === 413 || status === 400) setDraft(text);
        upsert((m) => ({
          ...m,
          interrupted: !!m.text,
          error: {
            message,
            retry: status === 0 || status >= 500 ? { text, voice } : undefined,
          },
        }));
      } finally {
        if (abort.current === ctrl) {
          abort.current = null;
          setBusy(false);
          setStatus(null);
        }
      }
    },
    [],
  );

  /** Shows the voice note, uploads it, then sends it (the reply needs its key). */
  const sendVoice = useCallback(
    async (rec: Recording) => {
      setRecording(false);
      const key = nextKey();
      const voice = {
        uri: rec.uri,
        ms: Math.round(rec.ms),
        levels: rec.levels,
      };
      setMsgs((ms) => [
        ...ms,
        { key, from: "user", text: "", cards: [], at: Date.now(), voice },
      ]);
      setBusy(true);
      const here = chat.current;
      let stored: string;
      try {
        [stored] = await uploadForImport([recordingFile(rec.uri)]);
      } catch {
        if (here !== chat.current) return;
        setBusy(false);
        setMsgs((ms) =>
          ms.map((m) =>
            m.key === key
              ? {
                  ...m,
                  error: {
                    message:
                      "Couldn't send the voice note. Check your connection.",
                  },
                }
              : m,
          ),
        );
        return;
      }
      if (here !== chat.current) return; // a new chat was started meanwhile
      setMsgs((ms) =>
        ms.map((m) =>
          m.key === key ? { ...m, voice: { ...voice, key: stored } } : m,
        ),
      );
      await send("", {
        echo: false,
        voice: { key: stored, ms: voice.ms },
        voiceMsg: key,
      });
    },
    [send],
  );

  // A first message from the Ask tab or Home: a starter, typed text, or a voice note. Deferred a tick so the screen
  // renders first.
  useEffect(() => {
    if (started.current || cidRef.current || (!params.q && !params.voice))
      return;
    // `started` is set when the timer fires, so StrictMode's mount-unmount-mount still sends exactly once.
    const t = setTimeout(() => {
      started.current = true;
      if (params.q) void send(params.q);
      else if (params.voice) {
        try {
          void sendVoice(JSON.parse(params.voice) as Recording);
        } catch {}
      }
    }, 0);
    return () => clearTimeout(t);
  }, [params.q, params.voice, send, sendVoice]);

  const retry = (r: Resend) => {
    // The server already has the user's message; drop the failed reply and ask again without repeating it.
    setMsgs((ms) =>
      ms.flatMap((m) =>
        !m.error ? [m] : m.text || m.voice ? [{ ...m, error: undefined }] : [],
      ),
    );
    void send(r.text, { echo: false, voice: r.voice });
  };

  const setCardState = (key: string, actionId: string, state: CardState) =>
    setMsgs((ms) =>
      ms.map((m) =>
        m.key === key
          ? {
              ...m,
              cards: m.cards.map((c) =>
                c.actionId === actionId ? { ...c, state } : c,
              ),
            }
          : m,
      ),
    );

  /** The cook confirmed a card with their own choices (kitchen, split meals): it keeps them, and is locked from here on. */
  const setDone = (key: string, cardId: string, data: unknown) => {
    const m = msgs.find((x) => x.key === key);
    const cards = (m?.cards ?? []).map((c) => (c.actionId === cardId ? { ...c, data, state: 'CONFIRMED' as const } : c));
    const asked = cards.filter((c) => asKitchen(c) || asNeeds(c));
    setMsgs((ms) =>
      ms.map((m) =>
        m.key === key ? { ...m, cards: m.cards.map((c) => (c.actionId === cardId ? { ...c, data, state: 'CONFIRMED' as const } : c)) } : m,
      ),
    );
    // The last thing a plan waited for: carry on at once.
    if (asked.some((c) => c.actionId === cardId) && asked.every((c) => c.state === 'CONFIRMED') && !busy && m === msgs[msgs.length - 1]) void send(carryOn(cards));
  };

  /** A fresh, empty chat, in place. It is only kept once something is sent. */
  const startNew = () => {
    chat.current++;
    abort.current?.abort();
    abort.current = null;
    started.current = true;
    cidRef.current = null;
    setCid(null);
    setTitle('');
    setMsgs([]);
    setLoading(false);
    setLoadError(false);
    setDraft('');
    setBusy(false);
    setStatus(null);
    setRecording(false);
    setTimeout(() => input.current?.focus(), 50);
  };

  const replying = busy && (msgs.length === 0 || msgs[msgs.length - 1].from === 'user');
  const answered = answeredQuestions(msgs);
  const empty = !loading && !loadError && msgs.length === 0 && !busy;

  return (
    <Page
      scrollRef={scroll}
      top={
        <TopBar line label={title || (cid ? 'Conversation' : 'New chat')} right={<RoundButton icon={SquarePen} label="New chat" onPress={startNew} />} />
      }
      onScroll={(e) => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
        follow.current.atEnd = contentOffset.y + layoutMeasurement.height > contentSize.height - 80;
      }}
      onContentSizeChange={() => {
        const f = follow.current;
        if (f.atEnd && (busy || Date.now() < f.until)) scroll.current?.scrollToEnd({ animated: busy });
      }}
      contentStyle={[{ gap: 22 }, empty && { flexGrow: 1, justifyContent: 'center' }]}
      footer={
        <>
          {remaining != null && remaining <= 10 && (
            <Text variant="caption" color="muted" align="center">
              {remaining === 0 ? 'No messages left today' : `${remaining} message${remaining === 1 ? '' : 's'} left today`}
            </Text>
          )}
          {recording ? (
            <VoiceRecorder onSend={(r) => void sendVoice(r)} onCancel={() => setRecording(false)} />
          ) : (
            <ComposerBar>
              <TextInput
                ref={input}
                accessibilityLabel="Ask Supermom"
                value={draft}
                onChangeText={setDraft}
                placeholder="Ask Supermom…"
                autoFocus={params.focus === '1'}
                placeholderTextColor={colors.muted}
                selectionColor={colors.maroon}
                multiline
                maxLength={2000}
                style={styles.input}
              />
              {draft.trim() ? (
                <ComposerAction icon={ArrowUp} label="Send" disabled={busy} onPress={() => {
                    Keyboard.dismiss();
                    void send(draft);
                  }} />
              ) : (
                <ComposerAction icon={Mic} label="Record a voice note" disabled={busy} onPress={() => setRecording(true)} />
              )}
            </ComposerBar>
          )}
        </>
      }>
      {loading && (
        <>
          <Skeleton height={52} style={{ width: '70%', alignSelf: 'flex-end' }} />
          <Skeleton height={96} />
          <Skeleton height={52} style={{ width: '55%', alignSelf: 'flex-end' }} />
        </>
      )}
      {loadError && (
        <Recovery
          art="envelope"
          title="Chat unavailable"
          message="Check your connection and try again."
          onRetry={() => {
            setLoadError(false);
            setLoading(true);
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {empty && (
        <Blank art="basket" title="What’s on hand?" message="Tell me what’s in the fridge, who’s eating and when you want to serve." />
      )}

      {msgs.map((m, i) => (
        <View key={m.key} style={{ gap: 14 }}>
          {m.from === 'user' ? (
            <Bubble>
              {m.voice && <ChatVoice voice={m.voice} pending={busy && i === msgs.length - 1} />}
              {!!m.text && <Text color="white">{m.text}</Text>}
            </Bubble>
          ) : (
            !!m.text && <Markdown text={m.text} />
          )}
          {m.interrupted && (
            <Text variant="small" color="muted">
              Reply cut short
            </Text>
          )}
          <ChatCards
            cards={m.cards}
            // The server saves the reply just after its cards arrive: a tap waits for that.
            locked={busy && i === msgs.length - 1}
            replaced={newerMeals(msgs, i)}
            conversationId={cid}
            answered={answered}
            onGrow={() => {
              follow.current.until = Date.now() + 800;
            }}
            newerKitchen={msgs.slice(i + 1).some((x) => x.cards.some((c) => asKitchen(c)))}
            onState={(actionId, state) => setCardState(m.key, actionId, state)}
            onDone={(cardId, data) => setDone(m.key, cardId, data)}
            onAddMeal={!busy && i === msgs.length - 1 ? () => input.current?.focus() : undefined}
            onContinue={!busy && i === msgs.length - 1 ? () => void send(carryOn(m.cards)) : undefined}
          />
          {m.error && (
            <Rise style={[styles.error, m.from === 'user' && { alignSelf: 'flex-end' }]}>
              <Text variant="small" color="warn" style={{ flexShrink: 1 }} accessibilityLiveRegion="polite">
                {m.error.message}
              </Text>
              {m.error.retry && !busy && <Link title="Retry" icon={RotateCcw} onPress={() => m.error?.retry && retry(m.error.retry)} />}
            </Rise>
          )}
        </View>
      ))}

      {((busy && status) || replying) && <Thinking text={status} />}
    </Page>
  );
}

/** The cook's answers on the cards of one reply, as their next message. */
function carryOn(cards: ChatCard[]) {
  const needs = cards.flatMap((c) => {
    const n = asNeeds(c);
    return n ? n.items.map((i, at) => ({ need: i.need, have: n.have?.[at] })) : [];
  });
  const list = (have: boolean) => needs.filter((n) => n.have === have).map((n) => n.need).join(', ');
  return [
    list(true) && `Ready: ${list(true)}.`,
    list(false) && `Not ready: ${list(false)}.`,
    cards.some((c) => asKitchen(c)) && 'My kitchen is confirmed.',
    'Please carry on.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** For each card of a recipe being added that a later card carries on from: the question it had asked. */
function answeredQuestions(msgs: Msg[]) {
  const out = new Map<string, string>();
  const last = new Map<string, number>(); // the turn of each recipe's latest card so far
  for (const c of msgs.flatMap((m) => m.cards)) {
    const add = asAddRecipe(c);
    if (!add) continue;
    const before = last.get(add.jobId);
    if (before !== undefined) out.set(`${add.jobId} ${before}`, add.question ?? '');
    last.set(add.jobId, add.turn ?? 0);
  }
  return out;
}

/** Meals proposed again further down ("make that 3 rotis"): an older card for the same meal can't be confirmed too. */
function newerMeals(msgs: Msg[], index: number) {
  return new Set(
    msgs
      .slice(index + 1)
      .flatMap((m) => m.cards)
      .flatMap((c) => {
        const meal = asMeal(c);
        const split = asSplit(c);
        return meal ? [`${meal.date} ${meal.mealType}`, meal.date] : split ? [split.date] : [];
      }),
  );
}

/** A voice note in the thread: plays the local recording, or the stored one (signed URL); then what it said. */
function ChatVoice({ voice, pending }: { voice: NonNullable<Msg['voice']>; pending: boolean }) {
  const signed = useSignedUrl(voice.uri ? null : voice.key);
  const uri = voice.uri ?? signed;
  return (
    <>
      {uri ? <VoiceNote dark badge={false} uri={uri} ms={voice.ms} levels={voice.levels ?? FLAT} /> : <View style={{ width: 250, height: 42 }} />}
      {(!!voice.transcript || pending) && (
        <Text variant="small" color="cream" style={{ maxWidth: 250 }}>
          {voice.transcript || 'Writing down what you said…'}
        </Text>
      )}
    </>
  );
}
const FLAT = Array.from({ length: 40 }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 1.7)));

const styles = StyleSheet.create({
  error: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  input: textStyle({ fontFamily: fonts.regular, fontSize: 16, color: colors.ink, flex: 1, minHeight: 44, maxHeight: 120, paddingLeft: 12, paddingVertical: 11 }),
});
