import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme/tokens';

/** What the user said, on burgundy at the right. Supermom's replies are plain text on the page. */
export function Bubble({ children }: { children: ReactNode }) {
  return <View style={styles.bubble}>{children}</View>;
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-end',
    maxWidth: '89%',
    gap: 6,
    paddingVertical: 15,
    paddingHorizontal: 18,
    borderRadius: 24,
    borderBottomRightRadius: 5,
    backgroundColor: colors.burgundy,
  },
});
