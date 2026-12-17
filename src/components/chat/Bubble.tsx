import { Check, CheckCheck } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

/** Chat colours: WhatsApp's layout in Supermom's palette. */
export const CHAT = {
  wallpaper: '#F6EEE6',
  agent: colors.white,
  user: colors.cream,
  meta: '#8C7A72',
  read: colors.info,
};

export function formatTime(at: number) {
  return new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

/** Time and, on the user's messages, a single tick (sent) or a double tick (Supermom answered). */
export function Meta({ at, from, read, onMedia }: { at: number; from: 'agent' | 'user'; read?: boolean; onMedia?: boolean }) {
  const color = onMedia ? colors.white : CHAT.meta;
  return (
    <View style={[styles.meta, onMedia && styles.metaOnMedia]}>
      <Text variant="caption" style={{ color, fontWeight: '400' }}>
        {formatTime(at)}
      </Text>
      {from === 'user' &&
        (read ? <CheckCheck size={15} color={onMedia ? colors.white : CHAT.read} /> : <Check size={15} color={color} />)}
    </View>
  );
}

/**
 * A chat bubble. `tail` draws WhatsApp's little corner on the first bubble of a run from the same sender.
 * `flush` drops the padding for photos and link previews. Put <Meta> inside as the last child.
 */
export function Bubble({
  from,
  tail,
  flush,
  wide,
  style,
  children,
}: {
  from: 'agent' | 'user';
  tail?: boolean;
  flush?: boolean;
  wide?: boolean;
  style?: ViewStyle;
  children: ReactNode;
}) {
  const user = from === 'user';
  return (
    <View style={[styles.row, user ? styles.rowUser : styles.rowAgent, tail && { marginTop: spacing.sm }]}>
      <View
        style={[
          styles.bubble,
          { backgroundColor: user ? CHAT.user : CHAT.agent },
          flush && styles.flush,
          wide && styles.wide,
          tail && (user ? { borderTopRightRadius: 0 } : { borderTopLeftRadius: 0 }),
          style,
        ]}>
        {children}
      </View>
      {tail && (
        <Svg width={8} height={13} viewBox="0 0 8 13" style={user ? styles.tailUser : styles.tailAgent}>
          <Path
            d={user ? 'M0 0H6.5C7.6 0 8.1 1.3 7.4 2.1L0 11Z' : 'M8 0H1.5C0.4 0 -0.1 1.3 0.6 2.1L8 11Z'}
            fill={user ? CHAT.user : CHAT.agent}
          />
        </Svg>
      )}
    </View>
  );
}

export function TextBubble({
  from,
  text,
  at,
  tail,
  read,
}: {
  from: 'agent' | 'user';
  text: string;
  at: number;
  tail?: boolean;
  read?: boolean;
}) {
  return (
    <Bubble from={from} tail={tail}>
      <Text>{text}</Text>
      <Meta at={at} from={from} read={read} />
    </Bubble>
  );
}

const styles = StyleSheet.create({
  row: { maxWidth: '84%', position: 'relative' },
  rowAgent: { alignSelf: 'flex-start', marginLeft: 8 },
  rowUser: { alignSelf: 'flex-end', marginRight: 8 },
  bubble: {
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  flush: { padding: 3, paddingBottom: 3 },
  wide: { minWidth: 270 },
  tailAgent: { position: 'absolute', top: 0, left: -7 },
  tailUser: { position: 'absolute', top: 0, right: -7 },
  meta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 3, marginTop: 2 },
  metaOnMedia: {
    position: 'absolute',
    right: 8,
    bottom: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.sm,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
});
