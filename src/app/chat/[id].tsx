import { Stack, useLocalSearchParams } from "expo-router";
import { Mic, RotateCcw, SendHorizontal } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Bubble, CHAT, Meta } from "@/components/chat/Bubble";
import { Markdown } from "@/components/chat/Markdown";
import { VoiceRecorder, type Recording } from "@/components/chat/Recorder";
import { useKeyboardInset } from "@/components/chat/useKeyboardInset";
import { ChatCards } from "@/components/chat/ChatCards";
import { VoiceNote } from "@/components/chat/VoiceNote";
import { TypingBubble, WorkingRow } from "@/components/chat/Working";
import { Mascot } from "@/components/Mascot";
import { Text } from "@/components/ui";
import {
  AgentError,
  STARTERS,
  asMeal,
  type CardState,
  loadMessages,
  sendChat,
  type ChatCard,
  type VoiceAttachment,
} from "@/lib/agent";
import { uploadForImport } from "@/lib/imports";
import { useSignedUrl } from "@/lib/recipe-photos";
import { colors, radii, spacing, type } from "@/theme/tokens";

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

const GREETING =
  "Hi! I'm Supermom 👋 Ask me what to cook with the time and things you have, or how to plan a meal. I'll look in your recipe book first.";

let seq = 0;
const nextKey = () => `m${++seq}`;

const recordingFile = (uri: string) => ({
  uri,
  mimeType: "audio/mp4",
  ext: uri.split(".").pop() || "m4a",
});

/**
 * Chat with Supermom (F5, P3-3). `id` is a conversation id, or "new". `q` sends a first message straight away (the
 * starters on the Ask tab and Home's Ask box); `voice` (see voiceParam) sends a voice note straight away. The reply streams in: typing dots, then the tool status line while Supermom checks the
 * book, then the text as it's written, then recipe cards.
 */
export default function ChatScreen() {
  const params = useLocalSearchParams<{
    id: string;
    q?: string;
    voice?: string;
    focus?: string; // "1": open with the keyboard up (Home's Ask bar)
  }>();
  const insets = useSafeAreaInsets();
  const [cid, setCid] = useState<string | null>(
    params.id && params.id !== "new" ? params.id : null,
  );
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(Boolean(cid));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null); // the tool status line
  const [remaining, setRemaining] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [openedAt] = useState(() => Date.now()); // the greeting's time
  const [keyboardRef, keyboardInset] = useKeyboardInset();
  const scroll = useRef<ScrollViewInstance>(null);
  const abort = useRef<AbortController | null>(null);
  const cidRef = useRef(cid);
  const started = useRef(false);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (keyboardInset) scroll.current?.scrollToEnd({ animated: true });
  }, [keyboardInset]);

  // Load an existing conversation.
  useEffect(() => {
    if (!params.id || params.id === "new") return;
    let live = true;
    loadMessages(params.id)
      .then((saved) => {
        if (!live) return;
        setMsgs(
          saved.map((m) => ({
            key: m.id,
            from: m.role === "USER" ? "user" : "agent",
            text: m.content,
            cards: m.cards,
            voice: m.voice ?? undefined,
            at: m.at,
            interrupted: m.interrupted,
          })),
        );
      })
      .catch(
        () =>
          live &&
          setLoadError("Couldn't load this chat. Check your connection."),
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [params.id]);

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
      // The reply bubble appears with the first text or card, so the typing dots show until then.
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
            switch (e.event) {
              case "meta":
                cidRef.current = e.conversationId;
                setCid(e.conversationId);
                setRemaining(e.remaining);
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
        if (abort.current === ctrl) abort.current = null;
        setBusy(false);
        setStatus(null);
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
      let stored: string;
      try {
        [stored] = await uploadForImport([recordingFile(rec.uri)]);
      } catch {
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

  const lastAgent = msgs.reduce(
    (at, m, i) => (m.from === "agent" ? i : at),
    -1,
  );
  const replying =
    busy && (msgs.length === 0 || msgs[msgs.length - 1].from === "user");
  const subtitle = busy ? (status ?? "typing…") : "online";

  return (
    <View
      ref={keyboardRef}
      style={{ flex: 1, backgroundColor: CHAT.wallpaper }}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          headerShadowVisible: false,
          headerTintColor: colors.maroonInk,
          headerStyle: { backgroundColor: colors.background },
          headerTitle: () => (
            <View style={styles.header}>
              <Mascot size={36} avatar />
              <View style={{ flexShrink: 1 }}>
                <Text variant="heading" color="maroonInk">
                  Supermom
                </Text>
                <Text
                  variant="caption"
                  color={busy ? "ok" : "muted"}
                  style={{ fontWeight: "400" }}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              </View>
            </View>
          ),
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
        {loading ? (
          <ActivityIndicator
            color={colors.maroon}
            style={{ marginTop: spacing.xl }}
          />
        ) : loadError ? (
          <View style={styles.dayChip}>
            <Text variant="small" color="warn">
              {loadError}
            </Text>
          </View>
        ) : msgs.length === 0 && !busy ? (
          <>
            <Bubble from="agent" tail>
              <Text>{GREETING}</Text>
              <Meta at={openedAt} from="agent" />
            </Bubble>
            <View style={styles.starters}>
              {STARTERS.map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  onPress={() => void send(s)}
                  style={({ pressed }) => [
                    styles.starter,
                    pressed && { backgroundColor: colors.cream },
                  ]}
                >
                  <Text variant="small" color="maroonInk">
                    {s}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        {msgs.map((m, i) => {
          const prev = msgs[i - 1];
          const tail = !prev || prev.from !== m.from;
          return (
            <View key={m.key} style={styles.group}>
              {(!!m.text || !!m.voice || !m.error) && (
                <Bubble from={m.from} tail={tail}>
                  {m.voice && <ChatVoice voice={m.voice} />}
                  {m.from === "agent" ? (
                    <Markdown text={m.text} />
                  ) : (
                    !!m.text && <Text>{m.text}</Text>
                  )}
                  {m.interrupted && (
                    <Text variant="caption" color="muted" style={styles.cut}>
                      Reply cut short
                    </Text>
                  )}
                  <Meta
                    at={m.at}
                    from={m.from}
                    read={m.from === "user" && i < lastAgent}
                  />
                </Bubble>
              )}
              <ChatCards
                cards={m.cards}
                // The server saves the reply just after its cards arrive: a tap waits for that.
                locked={busy && i === msgs.length - 1}
                replaced={newerMeals(msgs, i)}
                onState={(actionId, state) => setCardState(m.key, actionId, state)}
              />
              {m.error && (
                <View style={styles.errorRow}>
                  <Text variant="small" color="warn" style={{ flexShrink: 1 }}>
                    {m.error.message}
                  </Text>
                  {m.error.retry && !busy && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => retry(m.error!.retry!)}
                      style={styles.retry}
                    >
                      <RotateCcw size={14} color={colors.maroon} />
                      <Text
                        variant="small"
                        color="maroon"
                        style={{ fontWeight: "600" }}
                      >
                        Retry
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          );
        })}

        {busy && status ? (
          <WorkingRow lines={[status]} />
        ) : replying ? (
          <TypingBubble />
        ) : null}
      </ScrollView>

      {remaining != null && remaining <= 10 && (
        <Text
          variant="caption"
          color="muted"
          align="center"
          style={{ paddingTop: spacing.xs }}
        >
          {remaining === 0
            ? "No messages left today"
            : `${remaining} message${remaining === 1 ? "" : "s"} left today`}
        </Text>
      )}
      <View
        style={[
          styles.composer,
          {
            paddingBottom: keyboardInset
              ? keyboardInset + spacing.sm
              : Math.max(insets.bottom, spacing.sm),
          },
        ]}
      >
        {recording ? (
          <View style={{ flex: 1 }}>
            <VoiceRecorder
              onSend={(r) => void sendVoice(r)}
              onCancel={() => setRecording(false)}
            />
          </View>
        ) : (
          <>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Ask Supermom"
              autoFocus={params.focus === "1"}
              placeholderTextColor={colors.muted}
              multiline
              maxLength={2000}
              style={styles.input}
            />
            {draft.trim() ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send"
                disabled={busy}
                onPress={() => void send(draft)}
                style={[styles.send, busy && { opacity: 0.4 }]}
              >
                <SendHorizontal size={22} color={colors.white} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Record a voice note"
                disabled={busy}
                onPress={() => setRecording(true)}
                style={[styles.send, busy && { opacity: 0.4 }]}
              >
                <Mic size={22} color={colors.white} />
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  );
}

/** Meals proposed again further down ("make that 3 rotis"): an older card for the same meal can't be confirmed too. */
function newerMeals(msgs: Msg[], index: number) {
  return new Set(
    msgs
      .slice(index + 1)
      .flatMap((m) => m.cards)
      .flatMap((c) => {
        const meal = asMeal(c);
        return meal ? [`${meal.date} ${meal.mealType}`] : [];
      }),
  );
}

/** A voice note in the thread: plays the local recording, or the stored one (signed URL); then what it said. */
function ChatVoice({ voice }: { voice: NonNullable<Msg["voice"]> }) {
  const signed = useSignedUrl(voice.uri ? null : voice.key);
  const uri = voice.uri ?? signed;
  return (
    <View style={{ gap: spacing.xs }}>
      {uri ? (
        <VoiceNote uri={uri} ms={voice.ms} levels={voice.levels ?? FLAT} />
      ) : (
        <ActivityIndicator
          color={colors.maroon}
          style={{ width: 250, height: 42 }}
        />
      )}
      {!!voice.transcript && (
        <Text variant="small" color="muted" style={styles.transcript}>
          “{voice.transcript}”
        </Text>
      )}
    </View>
  );
}
const FLAT = Array.from(
  { length: 40 },
  (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 1.7)),
);

const styles = StyleSheet.create({
  transcript: { maxWidth: 250, fontStyle: "italic" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginLeft: -spacing.sm,
  },
  thread: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    gap: 3,
  },
  group: { gap: 3 },
  dayChip: {
    alignSelf: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
  },
  starters: {
    gap: spacing.xs,
    marginTop: spacing.sm,
    marginLeft: 8,
    width: "84%",
  },
  starter: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
  cut: { marginTop: 2, fontStyle: "italic", fontWeight: "400" },
  errorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    alignSelf: "flex-start",
    maxWidth: "84%",
    marginLeft: 12,
    marginTop: spacing.xs,
  },
  retry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.white,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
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
  send: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.maroon,
    alignItems: "center",
    justifyContent: "center",
  },
});
