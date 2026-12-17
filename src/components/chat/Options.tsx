import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Fragment } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

import { CHAT, Meta } from './Bubble';

export type Option = { id: string; label: string; hint?: string; Icon?: LucideIcon };

/**
 * An agent message with tappable choices inside it (the support-chat pattern): the question on top, then one
 * row per choice. Once a choice is made the rows lock and the chosen one stays marked.
 */
export function OptionsBubble({
  text,
  options,
  at,
  tail,
  chosen,
  onChoose,
}: {
  text: string;
  options: Option[];
  at: number;
  tail?: boolean;
  chosen?: string | null;
  onChoose: (id: string) => void;
}) {
  const locked = chosen != null;
  return (
    <View style={[styles.wrap, tail && { marginTop: spacing.sm }]}>
      <View style={[styles.head, tail && { borderTopLeftRadius: 0 }]}>
        <Text>{text}</Text>
        <Meta at={at} from="agent" />
      </View>
      {options.map(({ id, label, hint, Icon }) => {
        const on = chosen === id;
        return (
          <Fragment key={id}>
            <View style={styles.sep} />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: locked && !on, selected: on }}
              disabled={locked}
              onPress={() => onChoose(id)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.cream2 }, on && styles.rowOn]}>
              {Icon && (
                <View style={[styles.icon, locked && !on && { opacity: 0.45 }]}>
                  <Icon size={19} strokeWidth={2} color={colors.maroon} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" color={locked && !on ? 'muted' : 'maroon'}>
                  {label}
                </Text>
                {!!hint && (
                  <Text variant="small" color="muted">
                    {hint}
                  </Text>
                )}
              </View>
              {!locked && <ChevronRight size={18} color={colors.muted} />}
            </Pressable>
          </Fragment>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'flex-start',
    width: '84%',
    marginLeft: 8,
    borderRadius: radii.md,
    backgroundColor: CHAT.agent,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  head: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: 12 },
  rowOn: { backgroundColor: colors.cream2 },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
