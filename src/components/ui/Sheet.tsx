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
 * always in reach under it. Closes with Close, the scrim or the back button. `short` is for a quick look at something:
 * at most half the screen, with Close in a circle above it.
 */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
  scroll = true,
  short,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** false when the content brings its own list. */
  scroll?: boolean;
  short?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [root, keyboard] = useKeyboardInset();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View ref={root} style={[styles.root, { paddingBottom: keyboard }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sheet" style={styles.scrim} onPress={onClose} />
        <Rise from={30} ms={260} style={{ maxHeight: short ? height * 0.5 + FLOAT : (height - insets.top - keyboard) * 0.97 }}>
          {short && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [styles.float, pressed && { opacity: 0.8 }]}>
              <X size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
            </Pressable>
          )}
          <View style={[styles.sheet, { paddingBottom: (short ? 12 : 24) + (keyboard ? 0 : insets.bottom) }]}>
            {!short && <View style={styles.grab} />}
            {title && (
              <View style={styles.head}>
                <Text variant="sheet" accessibilityRole="header" style={styles.title}>
                  {title}
                </Text>
                {!short && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                    onPress={onClose}
                    style={({ pressed }) => [styles.close, pressed && { backgroundColor: colors.cream2 }]}>
                    <X size={21} strokeWidth={ICON_STROKE} color={colors.maroon} />
                  </Pressable>
                )}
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
          </View>
        </Rise>
        <ToastInModal />
      </View>
    </Modal>
  );
}

const FLOAT = 44 + 14; // the round Close and the gap under it

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  float: {
    width: 44,
    height: 44,
    marginBottom: 14,
    borderRadius: 22,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.maroon,
    backgroundColor: colors.background,
  },
  sheet: {
    flexShrink: 1,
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
