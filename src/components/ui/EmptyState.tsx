import { StyleSheet, View } from 'react-native';

import { Mascot, type MascotPose } from '@/components/Mascot';
import { spacing } from '@/theme/tokens';

import { Button } from './Button';
import { Text } from './Text';

/** Mascot-led empty state: empty book, no goals, no chats, first run. */
export function EmptyState({
  title,
  message,
  actionLabel,
  onAction,
  pose = 'default',
}: {
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  pose?: MascotPose;
}) {
  return (
    <View style={styles.wrap}>
      <Mascot size={120} pose={pose} />
      <Text variant="title" color="maroonInk" align="center">
        {title}
      </Text>
      {message && (
        <Text color="muted" align="center" style={{ maxWidth: 280 }}>
          {message}
        </Text>
      )}
      {actionLabel && <Button title={actionLabel} onPress={onAction} icon="add" style={{ marginTop: spacing.sm, alignSelf: 'center' }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
});
