import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/** Keyboard-safe scrolling layout for sign-in and onboarding forms. */
export function FormScreen({
  title,
  subtitle,
  children,
  footer,
  top,
}: {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Pinned under the scroll area (main actions). */
  footer?: ReactNode;
  /** Above the title (progress dots, mascot). */
  top?: ReactNode;
}) {
  return (
    <SafeAreaView edges={['bottom']} style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {top}
          {title && (
            <Text variant="title" color="maroonInk">
              {title}
            </Text>
          )}
          {subtitle && <Text color="muted">{subtitle}</Text>}
          <View style={{ gap: spacing.md, marginTop: spacing.sm }}>{children}</View>
        </ScrollView>
        {footer && <View style={styles.footer}>{footer}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxxl },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
  },
});
