import { X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, ICON_STROKE, radii, spacing } from '@/theme/tokens';

import { useKeyboardInset } from './useKeyboardInset';
import { Rise } from './Rise';
import { Text } from './Text';
import { ToastInModal } from './Toast';

/**
 * Bottom sheet over a scrim: title and Close, content that scrolls when it is tall, and `footer` (the save action)
 * always in reach under it. Closes with Close, the scrim or the back button.
 */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
  scroll = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** false when the content brings its own list. */
  scroll?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [root, keyboard] = useKeyboardInset();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View ref={root} style={[styles.root, { paddingBottom: keyboard }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sheet" style={styles.scrim} onPress={onClose} />
        <Rise
          from={30}
          ms={260}
          style={[styles.sheet, { maxHeight: (height - insets.top - keyboard) * 0.97, paddingBottom: 24 + (keyboard ? 0 : insets.bottom) }]}>
          <View style={styles.grab} />
          {title && (
            <View style={styles.head}>
              <Text variant="sheet" accessibilityRole="header" style={styles.title}>
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={({ pressed }) => [styles.close, pressed && { backgroundColor: colors.cream2 }]}>
                <X size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
              </Pressable>
            </View>
          )}
          {scroll ? (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          ) : (
            <View style={[styles.scroll, styles.content]}>{children}</View>
          )}
          {footer && <View style={styles.footer}>{footer}</View>}
        </Rise>
        <ToastInModal />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingTop: 24,
  },
  grab: { position: 'absolute', top: 9, alignSelf: 'center', width: 40, height: 4, borderRadius: 5, backgroundColor: colors.grabber },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: spacing.gutter, paddingBottom: 12 },
  title: { flex: 1 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, gap: 18 },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 18, gap: 8 },
});
