import { View } from 'react-native';

import { Button, Text } from '@/components/ui';
import { turnOnNotifications, usePermission } from '@/lib/notifications';
import { spacing } from '@/theme/tokens';

/** Shown with reminders while this phone won't show them. */
export function NotificationNotice() {
  const permission = usePermission();
  if (permission === 'granted' || permission === 'unknown') return null;
  if (permission === 'unavailable') {
    return (
      <Text variant="small" color="warn">
        This version of the app can’t show notifications.
      </Text>
    );
  }
  return (
    <View style={{ gap: spacing.sm, alignItems: 'flex-start' }}>
      <Text variant="small" color="warn">
        Notifications are off, so my reminders can’t reach you.
      </Text>
      <Button
        title={permission === 'blocked' ? 'Open settings' : 'Turn on'}
        size="sm"
        variant="secondary"
        onPress={() => void turnOnNotifications()}
      />
    </View>
  );
}
