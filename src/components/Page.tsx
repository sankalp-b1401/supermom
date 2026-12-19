import { router } from 'expo-router';
import { ArrowLeft, X } from 'lucide-react-native';
import { useState, type ReactNode, type Ref } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Art, RoundButton, Text, useKeyboardInset, useToastAbove, type ArtName } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/** Back to where the user came from; Home when the page was opened from outside (a link, a notification). */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** Back (or Close) and where you are, with an action at the end. */
export function TopBar({
  label,
  onBack = goBack,
  close,
  right,
  line,
}: {
  label?: string;
  /** Null: there is nowhere to go back to. */
  onBack?: (() => void) | null;
  close?: boolean;
  right?: ReactNode;
  line?: boolean;
}) {
  return (
    <View style={[styles.top, line && styles.topLine]}>
      {onBack && <RoundButton icon={close ? X : ArrowLeft} label={close ? 'Close' : 'Back'} onPress={onBack} />}
      <Text variant="bodyStrong" color="maroonInk" numberOfLines={1} style={{ flex: 1 }}>
        {label}
      </Text>
      {right}
    </View>
  );
}

/** The illustrated title of a page: eyebrow, serif title, drawing. */
export function Mast({ eyebrow, title, art, tone = 'cream2' }: { eyebrow: string; title: string; art: ArtName; tone?: 'cream' | 'cream2' }) {
  return (
    <View style={[styles.mast, { backgroundColor: colors[tone] }]}>
      <View style={{ flex: 1, gap: 8 }}>
        <Text variant="eyebrow">{eyebrow}</Text>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
      </View>
      <Art name={art} size={96} />
    </View>
  );
}

/**
 * A pushed page: top bar, a body that scrolls, and the main actions pinned under it, above the keyboard.
 * `panel` draws the account and preference style: a cream top with the body on a rounded sheet.
 */
export function Page({
  top,
  header,
  panel,
  children,
  footer,
  slim,
  scroll = true,
  contentStyle,
  scrollRef,
  onScroll,
  onContentSizeChange,
}: {
  top?: ReactNode;
  /** Full-width, above the padded content: a mast or a hero. It scrolls with the page. */
  header?: ReactNode;
  panel?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
  /** Less space around the footer. */
  slim?: boolean;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  scrollRef?: Ref<ScrollViewInstance>;
  onScroll?: ScrollViewProps['onScroll'];
  onContentSizeChange?: ScrollViewProps['onContentSizeChange'];
}) {
  const insets = useSafeAreaInsets();
  const [root, keyboard] = useKeyboardInset();
  const [footerHeight, setFooterHeight] = useState(0);
  useToastAbove(footer ? footerHeight : 0);
  const content = (
    <>
      {header}
      <View style={[styles.content, panel && styles.panel, !footer && { paddingBottom: 24 + insets.bottom }, contentStyle]}>{children}</View>
    </>
  );
  return (
    <View ref={root} style={[styles.page, { paddingTop: insets.top, paddingBottom: keyboard }, panel && { backgroundColor: colors.cream }]}>
      {top}
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          onScroll={onScroll}
          onContentSizeChange={onContentSizeChange}
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {content}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{content}</View>
      )}
      {footer && (
        <View
          onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
          style={[styles.footer, slim && { paddingTop: 10 }, { paddingBottom: (slim ? 10 : 20) + (keyboard ? 0 : insets.bottom) }]}>
          {footer}
        </View>
      )}
    </View>
  );
}

/** Two buttons side by side in a footer or sheet. */
export function Pair({ children }: { children: ReactNode }) {
  return <View style={styles.pair}>{children}</View>;
}

export const FOOTER_SHADOW = { boxShadow: '0 -5px 22px rgba(96, 19, 41, 0.04)' } as object;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  top: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12, paddingBottom: 8, paddingHorizontal: 19 },
  topLine: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mast: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 16, paddingBottom: 28, paddingHorizontal: spacing.gutter, minHeight: 140 },
  content: { flexGrow: 1, paddingHorizontal: spacing.gutter, paddingTop: 18, paddingBottom: 24, gap: 18 },
  panel: { backgroundColor: colors.background, borderTopLeftRadius: 34, borderTopRightRadius: 34, paddingTop: 28 },
  footer: { backgroundColor: colors.background, paddingTop: 18, paddingHorizontal: spacing.gutter, gap: 8, ...FOOTER_SHADOW },
  pair: { flexDirection: 'row', gap: 10 },
});
