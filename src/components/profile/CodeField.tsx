import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Text } from '@/components/ui';
import { colors, radii } from '@/theme/tokens';

const DIGITS = 6;

/** The 6-digit code from an email: one text field (so pasting and autofill work), drawn as six boxes. */
export function CodeField({ value, onChange, error, onSubmit }: { value: string; onChange: (code: string) => void; error?: string; onSubmit?: () => void }) {
  const [focused, setFocused] = useState(false);
  const at = Math.min(value.length, DIGITS - 1);
  return (
    <View>
      <Text variant="label" style={{ marginBottom: 6 }}>
        6-digit code
      </Text>
      <View>
        <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: DIGITS }, (_, i) => (
            <View key={i} style={[styles.box, { borderColor: error ? colors.danger : focused && i === at ? colors.maroon : colors.border }]}>
              <Text variant="bodyStrong" style={{ fontSize: 20, lineHeight: 26 }}>
                {value[i] ?? ''}
              </Text>
            </View>
          ))}
        </View>
        <TextInput
          accessibilityLabel="6-digit code"
          value={value}
          onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, DIGITS))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSubmitEditing={onSubmit}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          caretHidden
          style={styles.field}
        />
      </View>
      {error && (
        <Text variant="small" color="danger" style={{ marginTop: 6 }} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  box: {
    flex: 1,
    height: 58,
    borderRadius: radii.md,
    borderWidth: 1,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Covers the boxes, with its own text see-through, so a tap or a long press to paste reaches it.
  field: { ...StyleSheet.absoluteFill, color: 'transparent', backgroundColor: 'transparent', ...({ outlineStyle: 'none' } as object) },
});
