import NetInfo from '@react-native-community/netinfo';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Text } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/** Thin banner at the top while the phone is offline. */
export function NetworkBanner() {
  const insets = useSafeAreaInsets();
  const [offline, setOffline] = useState(false);

  useEffect(
    () =>
      NetInfo.addEventListener((s) => {
        // isInternetReachable is null while unknown; only treat an explicit false as offline.
        setOffline(s.isConnected === false || s.isInternetReachable === false);
      }),
    [],
  );

  if (!offline) return null;
  return (
    <View accessibilityRole="alert" style={[styles.banner, { paddingTop: insets.top + spacing.xs }]}>
      <Icon name="wifi_off" size={16} color="white" />
      <Text variant="small" color="white" style={{ fontWeight: '600' }}>
        {"You're offline. Changes will sync when you're back."}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 900,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.maroonInk,
    paddingBottom: spacing.xs,
  },
});
