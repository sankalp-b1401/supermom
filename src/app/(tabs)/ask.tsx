import { router, useFocusEffect } from 'expo-router';
import { History, SquarePen } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AskBox } from '@/components/AskBox';
import { Screen } from '@/components/Screen';
import { Art, Confirm, Link, Notice, RoundButton, Sheet, Skeleton, Text, toast } from '@/components/ui';
import { STARTERS, deleteConversation, listConversations, type Conversation } from '@/lib/agent';
import { colors, radii } from '@/theme/tokens';

const RECENT = 3; // on the page; History has them all

/** "12:40 pm" today, "Yesterday", a weekday this week, else "17 Dec". */
function when(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString('en-IN', { weekday: 'long' });
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const newChat = (q?: string) =>
  router.push({ pathname: '/chat/[id]', params: q ? { id: 'new', q } : { id: 'new', focus: '1' } });

/** Ask tab (F5): four things to ask Supermom, the latest chats, and the Ask bar. Long-press a chat to delete it. */
export default function AskScreen() {
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [error, setError] = useState(false);
  const [history, setHistory] = useState(false);
  const [deleting, setDeleting] = useState<Conversation | null>(null);

  const load = useCallback(() => {
    let live = true;
    listConversations()
      .then((c) => {
        if (!live) return;
        setChats(c);
        setError(false);
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, []);
  useFocusEffect(load);

  const row = (c: Conversation, i: number) => (
    <Pressable
      key={c.id}
      accessibilityRole="button"
      style={({ pressed }) => [styles.chat, i > 0 && styles.line, pressed && { opacity: 0.6 }]}
      onPress={() => {
        setHistory(false);
        router.push({ pathname: '/chat/[id]', params: { id: c.id, title: c.title } });
      }}
      onLongPress={() => {
        setHistory(false);
        setDeleting(c);
      }}>
      <Text style={{ flex: 1, fontSize: 14 }} numberOfLines={1}>
        {c.title}
      </Text>
      <Text variant="caption" color="muted">
        {when(c.lastMessageAt)}
      </Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1 }}>
      <Screen dock={<AskBox />}>
        <View style={styles.between}>
          <Text variant="eyebrow">Your kitchen assistant</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <RoundButton icon={History} label="Past conversations" onPress={() => setHistory(true)} />
            <RoundButton icon={SquarePen} label="New chat" onPress={() => newChat()} />
          </View>
        </View>
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Art name="handi" size={128} />
          <Text variant="title" align="center" accessibilityRole="header">
            What’s cooking?
          </Text>
        </View>
        <View style={styles.tiles}>
          <Tile ask={STARTERS.quick} />
          <Tile ask={STARTERS.menu} />
          <Tile ask={STARTERS.goal} />
          <Tile ask={STARTERS.log} />
        </View>
        <View style={{ gap: 4, marginTop: 12 }}>
          <Text variant="label" color="burgundy" accessibilityRole="header">
            Recent conversations
          </Text>
          {chats ? (
            chats.length ? (
              <View>{chats.slice(0, RECENT).map(row)}</View>
            ) : (
              <Text variant="small" color="muted">
                Your chats will be kept here.
              </Text>
            )
          ) : error ? (
            <Notice right={<Link title="Try again" onPress={load} />}>Couldn’t load your chats.</Notice>
          ) : (
            <View style={{ gap: 8 }}>
              <Skeleton height={36} />
              <Skeleton height={36} />
            </View>
          )}
        </View>
      </Screen>

      <Sheet visible={history} onClose={() => setHistory(false)} title="Conversations">
        {chats?.length ? (
          <View>
            {chats.map(row)}
            <Text variant="small" color="muted" style={{ paddingTop: 12 }}>
              Press and hold a chat to delete it.
            </Text>
          </View>
        ) : (
          <Text color="muted">{error ? 'Couldn’t load your chats. Check your connection.' : 'Your chats will be kept here.'}</Text>
        )}
      </Sheet>
      <Confirm
        visible={!!deleting}
        title="Delete chat?"
        message={`“${deleting?.title ?? ''}” and its messages will be deleted.`}
        keep="Keep chat"
        action="Delete chat"
        onKeep={() => setDeleting(null)}
        onConfirm={() => {
          const c = deleting;
          if (!c) return;
          setDeleting(null);
          setChats((cs) => cs?.filter((x) => x.id !== c.id) ?? null);
          deleteConversation(c.id).catch(() => {
            toast({ kind: 'error', message: 'Couldn’t delete that chat.' });
            load();
          });
        }}
      />
    </View>
  );
}

/** One thing to ask, in the words that are sent. */
function Tile({ ask }: { ask: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => newChat(ask)}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.8 }]}>
      <Text color="burgundy" style={{ fontSize: 14, lineHeight: 20 }}>
        {ask}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  chat: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  // Two to a row: wider than a third, so a third never fits beside them.
  tile: { flexGrow: 1, flexBasis: '45%', minHeight: 76, justifyContent: 'center', padding: 16, borderRadius: radii.md, backgroundColor: colors.cream },
});
