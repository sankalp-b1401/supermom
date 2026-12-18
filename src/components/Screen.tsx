import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTabBarInset } from '@/components/TabBar';
import { Text, useKeyboardInset, useToastAbove } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/** Title row of a tab: an optional line above it, the title, and its action. */
export function TabTitle({ eyebrow, title, right }: { eyebrow?: string; title: string; right?: ReactNode }) {
  return (
    <View style={styles.title}>
      <View style={{ flex: 1, gap: 6 }}>
        {!!eyebrow && <Text variant="eyebrow">{eyebrow}</Text>}
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
      </View>
      {right}
    </View>
  );
}

/**
 * A tab's page. Content runs behind the tab bar and clears it at the end. `dock` sits on top of the tab bar (the Ask
 * bar, quick meal entry) and moves up with the keyboard.
 */
export function Screen({
  children,
  dock,
  scroll = true,
  refreshControl,
}: {
  children: ReactNode;
  dock?: ReactNode;
  /** false: children fill the space and scroll themselves; use `useTabBarInset()` for the space at the end. */
  scroll?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
}) {
  const insets = useSafeAreaInsets();
  const tabInset = useTabBarInset();
  const [root, keyboard] = useKeyboardInset();
  const [dockHeight, setDockHeight] = useState(0);
  useToastAbove(tabInset + (dock ? dockHeight : 0));
  return (
    <View ref={root} style={[styles.page, { paddingTop: insets.top }]}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: tabInset + (dock ? dockHeight : 0) + 18 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={refreshControl}>
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{children}</View>
      )}
      {dock && (
        <View
          pointerEvents="box-none"
          onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
          style={[styles.dock, { bottom: keyboard || tabInset }]}>
          <View pointerEvents="none" style={[styles.dockFill, { top: Math.max(0, dockHeight - DOCK_GAP - BAR_HALF) }]} />
          {dock}
        </View>
      )}
    </View>
  );
}

const DOCK_GAP = 12; // between the bar and the tab bar
const BAR_HALF = 30;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  title: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 24, gap: 18 },
  dock: { position: 'absolute', left: 0, right: 0, paddingHorizontal: spacing.gutter, paddingBottom: DOCK_GAP },
  // Solid from the middle of the bar, so the page shows right up to its top edge, down behind the tab bar's rounded corners.
  dockFill: { position: 'absolute', left: 0, right: 0, bottom: -26, backgroundColor: colors.background },
});
