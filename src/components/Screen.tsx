import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { useContext, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTabBarInset } from '@/components/TabBar';
import { Text } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/** Standard tab screen: safe area, title row and scrolling content. */
export function Screen({
  title,
  subtitle,
  right,
  children,
  scroll = true,
  compactTitle = false,
}: {
  title: string;
  /** Smaller title, for screens whose content should lead (Home). */
  compactTitle?: boolean;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  /** true: scrolls. false: fixed, padded. 'bare': children fill the space and manage their own scrolling
   *  and padding (lists that load more as you scroll); use `useTabBarInset()` for the bottom padding. */
  scroll?: boolean | 'bare';
}) {
  // Tab screens run behind the floating tab bar, so leave room for its body (not the Ask button's rise).
  const inTabs = useContext(BottomTabBarHeightContext) !== undefined;
  const tabInset = useTabBarInset();
  const bottom = { paddingBottom: (inTabs ? tabInset : 0) + spacing.xl };
  const header = (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        {subtitle && (
          <Text variant="small" color="muted">
            {subtitle}
          </Text>
        )}
        <Text variant="title" color="maroonInk" style={compactTitle && styles.compact}>
          {title}
        </Text>
      </View>
      {right}
    </View>
  );
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      {header}
      {scroll === 'bare' ? (
        <View style={{ flex: 1 }}>{children}</View>
      ) : scroll ? (
        <ScrollView contentContainerStyle={[styles.content, bottom]}>{children}</ScrollView>
      ) : (
        <View style={[styles.content, bottom, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  compact: { fontSize: 18, lineHeight: 24 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
});
