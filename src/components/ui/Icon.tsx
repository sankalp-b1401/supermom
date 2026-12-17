import type { AndroidSymbol } from 'expo-symbols';
import { SymbolView } from 'expo-symbols';

import { colors, type ColorName } from '@/theme/tokens';

export type IconName = AndroidSymbol;

/** Material Symbols on Android and web (the app is Android-only). */
export function Icon({
  name,
  size = 22,
  color = 'ink',
}: {
  name: IconName;
  size?: number;
  color?: ColorName;
}) {
  return <SymbolView name={{ android: name, web: name }} size={size} tintColor={colors[color]} />;
}
