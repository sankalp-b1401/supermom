import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { BookOpen, House, MessagesSquare, Target, Utensils, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { colors, ICON_STROKE, radii } from '@/theme/tokens';

export { ICON_STROKE };

const TAB_ICONS: Record<string, LucideIcon> = {
  index: House,
  recipes: BookOpen,
  ask: MessagesSquare,
  log: Utensils,
  goals: Target,
};
const BAR = 76; // height above the system inset

/** Space a tab screen must leave at its bottom. */
export function useTabBarInset() {
  return BAR + useSafeAreaInsets().bottom;
}

/** White rounded bar over the page, with Ask as a dark button in the middle. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { height: BAR + insets.bottom, paddingBottom: 11 + insets.bottom }]}>
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const focused = state.index === index;
        const label = typeof options.title === 'string' ? options.title : route.name;
        const ask = route.name === 'ask';
        const Icon = TAB_ICONS[route.name] ?? House;
        const tint = ask ? colors.cream2 : focused ? colors.maroon : colors.muted;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={ask ? 'Ask Supermom' : label}
            onPress={() => {
              const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            }}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [styles.slot, ask && styles.ask, ask && focused && styles.askOn, pressed && { opacity: 0.75 }]}>
            <Icon size={22} strokeWidth={focused ? 2.3 : ICON_STROKE} color={tint} />
            <Text variant="eyebrow" numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.label, { color: tint }, focused && styles.labelOn]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 9,
    paddingHorizontal: 8,
    backgroundColor: colors.white,
    borderTopLeftRadius: radii.panel,
    borderTopRightRadius: radii.panel,
    ...({ boxShadow: '0 -4px 20px rgba(94, 18, 40, 0.045)' } as object),
  },
  slot: { flex: 1, height: 56, alignItems: 'center', justifyContent: 'center', gap: 5 },
  ask: { flexGrow: 0, flexShrink: 0, flexBasis: 56, borderRadius: 20, backgroundColor: colors.burgundy, gap: 2 },
  askOn: { backgroundColor: colors.maroon },
  label: { letterSpacing: -0.1, textTransform: 'none', fontWeight: '600' },
  labelOn: { fontWeight: '800' },
});
