import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, MessageCircle, SquarePen } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { Mascot } from '@/components/Mascot';
import { Screen } from '@/components/Screen';
import { Text, toast } from '@/components/ui';
import { STARTERS, deleteConversation, listConversations, type Conversation } from '@/lib/agent';
import { colors, radii, spacing } from '@/theme/tokens';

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

/** Ask tab (F5): start a chat (or tap a starter), and the list of past chats, newest first. */
export default function AskScreen() {
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [error, setError] = useState(false);

  useFocusEffect(
    useCallback(() => {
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
    }, []),
  );

  const open = (id: string, q?: string) =>
    router.push({ pathname: '/chat/[id]', params: q ? { id, q } : { id } });

  const remove = (c: Conversation) =>
    Alert.alert('Delete this chat?', `"${c.title}" and its messages will be deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          setChats((cs) => cs?.filter((x) => x.id !== c.id) ?? null);
          deleteConversation(c.id).catch(() => toast({ kind: 'error', message: "Couldn't delete that chat" }));
        },
      },
    ]);

  return (
    <Screen
      title="Ask Supermom"
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chat"
          onPress={() => open('new')}
          style={({ pressed }) => [styles.newBtn, pressed && { opacity: 0.8 }]}>
          <SquarePen size={18} color={colors.white} />
          <Text variant="bodyStrong" color="white">
            New chat
          </Text>
        </Pressable>
      }>
      <View style={styles.hello}>
        <Mascot size={56} avatar />
        <View style={{ flex: 1 }}>
          <Text variant="heading" color="maroonInk">
            What shall we cook?
          </Text>
          <Text variant="small" color="muted">
            I know your recipe book, your diet and your kitchen.
          </Text>
        </View>
      </View>

      <Text variant="caption" color="muted" style={styles.section}>
        TRY ASKING
      </Text>
      <View style={styles.starters}>
        {STARTERS.map((s) => (
          <Pressable
            key={s}
            accessibilityRole="button"
            onPress={() => open('new', s)}
            style={({ pressed }) => [styles.starter, pressed && { backgroundColor: colors.cream }]}>
            <Text variant="small" color="maroonInk" style={{ flex: 1 }}>
              {s}
            </Text>
            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
        ))}
      </View>

      <Text variant="caption" color="muted" style={styles.section}>
        YOUR CHATS
      </Text>
      {chats === null && !error ? (
        <ActivityIndicator color={colors.maroon} style={{ marginTop: spacing.md }} />
      ) : error && !chats ? (
        <Text variant="small" color="warn">
          Couldn&apos;t load your chats. Check your connection.
        </Text>
      ) : chats && chats.length === 0 ? (
        <Text variant="small" color="muted">
          No chats yet. Ask anything about cooking to start one.
        </Text>
      ) : (
        <View style={styles.list}>
          {chats?.map((c, i) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityHint="Long-press to delete"
              onPress={() => open(c.id)}
              onLongPress={() => remove(c)}
              style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && { backgroundColor: colors.cream2 }]}>
              <View style={styles.rowIcon}>
                <MessageCircle size={18} color={colors.maroon} />
              </View>
              <Text style={{ flex: 1 }} numberOfLines={1}>
                {c.title}
              </Text>
              <Text variant="caption" color="muted" style={{ fontWeight: '400' }}>
                {when(c.lastMessageAt)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.maroon,
  },
  hello: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.cream,
  },
  section: { marginTop: spacing.xl, marginBottom: spacing.sm, letterSpacing: 0.6 },
  starters: { gap: spacing.sm },
  starter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  list: {
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: 14 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.cream2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
