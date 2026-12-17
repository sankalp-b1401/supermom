import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radii, shadow, spacing, type ColorName } from '@/theme/tokens';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export type ToastKind = 'info' | 'success' | 'error';
export type ToastInput = {
  message: string;
  kind?: ToastKind;
  action?: { label: string; onPress: () => void };
  durationMs?: number;
};

const kinds: Record<ToastKind, { icon: IconName; color: ColorName }> = {
  info: { icon: 'info', color: 'info' },
  success: { icon: 'check_circle', color: 'ok' },
  error: { icon: 'error', color: 'warn' },
};

type Ctx = { show: (t: ToastInput) => void };
const ToastContext = createContext<Ctx>({ show: () => {} });

/** Imperative handle so non-React code (API clients, error handlers) can raise a toast. */
let globalShow: ((t: ToastInput) => void) | null = null;
export function toast(t: ToastInput | string) {
  globalShow?.(typeof t === 'string' ? { message: t } : t);
}
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<(ToastInput & { id: number }) | null>(null);
  const [y] = useState(() => new Animated.Value(-120));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    Animated.timing(y, { toValue: -120, duration: 180, useNativeDriver: true }).start(() => setCurrent(null));
  }, [y]);

  const show = useCallback(
    (t: ToastInput) => {
      if (timer.current) clearTimeout(timer.current);
      setCurrent({ ...t, id: Date.now() });
      Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
      timer.current = setTimeout(hide, t.durationMs ?? (t.kind === 'error' ? 5000 : 3500));
    },
    [hide, y],
  );

  useEffect(() => {
    globalShow = show;
    return () => {
      globalShow = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [show]);

  const k = kinds[current?.kind ?? 'info'];
  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      {current && (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.wrap, { top: insets.top + spacing.sm, transform: [{ translateY: y }] }]}>
          <Pressable accessibilityRole="alert" onPress={hide} style={styles.toast}>
            <Icon name={k.icon} color={k.color} size={20} />
            <View style={{ flex: 1 }}>
              <Text variant="small">{current.message}</Text>
            </View>
            {current.action && (
              <Pressable
                onPress={() => {
                  current.action?.onPress();
                  hide();
                }}
                hitSlop={8}>
                <Text variant="small" color="maroon" style={{ fontWeight: '700' }}>
                  {current.action.label}
                </Text>
              </Pressable>
            )}
          </Pressable>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 1000 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    ...shadow.card,
    elevation: 10,
  },
});
