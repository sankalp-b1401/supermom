import { useFocusEffect } from 'expo-router';
import { Check, CircleAlert, Info, type LucideIcon } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, ICON_STROKE, spacing } from '@/theme/tokens';

import { Rise } from './Rise';
import { Text } from './Text';

export type ToastKind = 'info' | 'success' | 'error';
export type ToastInput = {
  message: string;
  kind?: ToastKind;
  action?: { label: string; onPress: () => void };
  durationMs?: number;
  /** How far up it sits, when just above the bottom buttons would cover what was tapped. */
  above?: number;
};

const kinds: Record<ToastKind, { icon: LucideIcon; bg: string }> = {
  info: { icon: Info, bg: colors.maroonInk },
  success: { icon: Check, bg: colors.ok },
  error: { icon: CircleAlert, bg: colors.danger },
};

type Shown = ToastInput & { id: number; above: number };
type Ctx = { show: (t: ToastInput) => void; hide: () => void; current: Shown | null };
const ToastContext = createContext<Ctx>({ show: () => {}, hide: () => {}, current: null });

/** Imperative handle so non-React code (API clients, error handlers) can raise a toast. */
let globalShow: ((t: ToastInput) => void) | null = null;
export function toast(t: ToastInput | string) {
  globalShow?.(typeof t === 'string' ? { message: t } : t);
}
export const useToast = () => useContext(ToastContext);

/** Height of the buttons or bars at the bottom of the screen in front; a toast shows just above them. */
const bottomAreas: { height: number }[] = []; // a page opened inside another (cook mode) goes on top, then comes off
const bottomHeight = () => bottomAreas.at(-1)?.height ?? 0;
export function useToastAbove(height: number) {
  useFocusEffect(
    useCallback(() => {
      const area = { height };
      bottomAreas.push(area);
      return () => {
        bottomAreas.splice(bottomAreas.indexOf(area), 1);
      };
    }, [height]),
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<Shown | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => setCurrent(null), []);
  const show = useCallback(
    (t: ToastInput) => {
      if (timer.current) clearTimeout(timer.current);
      const id = Date.now();
      setCurrent({ ...t, id, above: t.above ?? bottomHeight() });
      // The action usually goes back to another screen: sit above that one's buttons.
      if (t.above == null) setTimeout(() => setCurrent((c) => (c?.id === id ? { ...c, above: bottomHeight() } : c)), 450);
      timer.current = setTimeout(hide, t.durationMs ?? (t.kind === 'error' ? 5000 : 3500));
    },
    [hide],
  );

  useEffect(() => {
    globalShow = show;
    return () => {
      globalShow = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [show]);

  return (
    <ToastContext.Provider value={{ show, hide, current }}>
      {children}
      {current && (
        <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(current.above, insets.bottom + 12) + 8 }]}>
          <ToastCard key={current.id} from={30} />
        </View>
      )}
    </ToastContext.Provider>
  );
}

/** The same toast inside an open sheet or dialog: those cover the whole app, the usual toast included. At the top, off the buttons. */
export function ToastInModal() {
  const { current } = useContext(ToastContext);
  const insets = useSafeAreaInsets();
  if (!current) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 10 }]}>
      <ToastCard key={current.id} from={-30} />
    </View>
  );
}

function ToastCard({ from }: { from: number }) {
  const { current, hide } = useContext(ToastContext);
  if (!current) return null;
  const { icon: Icon, bg } = kinds[current.kind ?? 'info'];
  return (
    <Rise from={from} ms={260}>
      <Pressable accessibilityRole="alert" accessibilityLiveRegion="polite" onPress={hide} style={[styles.toast, { backgroundColor: bg }]}>
        <Icon size={20} strokeWidth={ICON_STROKE} color={colors.white} />
        <Text color="white" style={{ flex: 1 }}>
          {current.message}
        </Text>
        {current.action && (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              current.action?.onPress();
              hide();
            }}
            hitSlop={12}>
            <Text variant="label" color="white" style={{ textDecorationLine: 'underline' }}>
              {current.action.label}
            </Text>
          </Pressable>
        )}
      </Pressable>
    </Rise>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.gutter, right: spacing.gutter, zIndex: 1000 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 49, borderRadius: 14, padding: 14 },
});
