import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import { WifiOff } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { colors, ICON_STROKE } from '@/theme/tokens';

/** While the phone is offline, a bar at the top says so and the app moves down under it: nothing is covered. */
export function NetworkFrame({ children }: { children: ReactNode }) {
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

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={offline ? 'light' : 'dark'} />
      {offline && (
        <View accessibilityRole="alert" style={[styles.banner, { paddingTop: insets.top + 10 }]}>
          <WifiOff size={17} strokeWidth={ICON_STROKE} color={colors.white} />
          <Text variant="small" color="white" style={{ flexShrink: 1 }}>
            Offline · Reconnect to load and save changes
          </Text>
        </View>
      )}
      <SafeAreaInsetsContext.Provider value={offline ? { ...insets, top: 0 } : insets}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.maroonInk,
    paddingBottom: 10,
    paddingHorizontal: 12,
  },
});
