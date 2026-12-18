import { router, useFocusEffect } from 'expo-router';
import { CalendarDays, History, Timer, Utensils, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AskBox } from '@/components/AskBox';
import { Screen } from '@/components/Screen';
import { Art, Confirm, Link, Notice, RoundButton, Row, Sheet, Skeleton, Text, toast } from '@/components/ui';
import { STARTERS, deleteConversation, listConversations, type Conversation } from '@/lib/agent';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

const RECENT = 5; // on the page; History has them all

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

/** Ask tab (F5): three ways to start a chat, the past chats, and the Ask bar. Long-press a chat to delete it. */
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
    <Row
      key={c.id}
      line={i > 0}
      light
      title={c.title}
      note={when(c.lastMessageAt)}
      onPress={() => {
        setHistory(false);
        router.push({ pathname: '/chat/[id]', params: { id: c.id, title: c.title } });
      }}
      onLongPress={() => {
        setHistory(false);
        setDeleting(c);
      }}
    />
  );

  return (
    <View style={{ flex: 1 }}>
      <Screen dock={<AskBox />}>
        <View style={styles.between}>
          <Text variant="eyebrow">Your kitchen assistant</Text>
          <RoundButton icon={History} label="Past conversations" onPress={() => setHistory(true)} />
        </View>
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Art name="handi" size={154} />
          <Text variant="title" align="center" accessibilityRole="header">
            What’s cooking?
          </Text>
        </View>
        <View style={styles.tiles}>
          <Tile icon={Timer} title="Quick dinner" onPress={() => newChat(STARTERS.quick)} />
          <Tile icon={CalendarDays} title="Plan a menu" deep onPress={() => newChat(STARTERS.menu)} />
          <Tile icon={Utensils} title="Log a meal" onPress={() => newChat(STARTERS.log)} />
        </View>
        <View style={styles.between}>
          <Text variant="heading">Conversations</Text>
          <Link title="New chat" onPress={() => newChat()} />
        </View>
        {chats ? (
          chats.length ? (
            <View>{chats.slice(0, RECENT).map(row)}</View>
          ) : (
            <Text color="muted">Your chats will be kept here.</Text>
          )
        ) : error ? (
          <Notice right={<Link title="Try again" onPress={load} />}>Couldn’t load your chats.</Notice>
        ) : (
          <View style={{ gap: 12 }}>
            <Skeleton height={58} />
            <Skeleton height={58} />
          </View>
        )}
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

function Tile({ icon: Icon, title, deep, onPress }: { icon: LucideIcon; title: string; deep?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.tile, deep && { backgroundColor: colors.burgundy }, pressed && { opacity: 0.8 }]}>
      <Icon size={22} strokeWidth={ICON_STROKE} color={deep ? colors.background : colors.burgundy} />
      <Text variant="label" color={deep ? 'background' : 'burgundy'} style={{ fontSize: 13 }}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, minHeight: 81, gap: 9, paddingVertical: 16, paddingHorizontal: 9, borderRadius: radii.xl, backgroundColor: colors.cream },
});
