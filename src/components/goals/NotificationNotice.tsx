import { BellOff } from 'lucide-react-native';

import { Link, Notice } from '@/components/ui';
import { turnOnNotifications, usePermission } from '@/lib/notifications';

/** Shown with reminders while this phone won't show them. */
export function NotificationNotice() {
  const permission = usePermission();
  if (permission === 'granted' || permission === 'unknown') return null;
  if (permission === 'unavailable') return <Notice icon={BellOff}>This version of the app can’t show notifications.</Notice>;
  return (
    <Notice
      icon={BellOff}
      right={<Link title={permission === 'blocked' ? 'Settings' : 'Turn on'} onPress={() => void turnOnNotifications()} />}>
      Notifications are off, so reminders can’t reach you.
    </Notice>
  );
}
