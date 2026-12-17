import { useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radii, spacing, type } from '@/theme/tokens';

import { Text } from './Text';

export type InputProps = TextInputProps & {
  label?: string;
  error?: string;
  hint?: string;
};

export function Input({ label, error, hint, style, onFocus, onBlur, ...rest }: InputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing.xs }}>
      {label && (
        <Text variant="small" color="muted" style={{ fontWeight: '600' }}>
          {label}
        </Text>
      )}
      <TextInput
        placeholderTextColor={colors.muted}
        selectionColor={colors.maroon}
        {...rest}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          rest.multiline && styles.multi,
          { borderColor: error ? colors.warn : focused ? colors.maroon : colors.line },
          style,
        ]}
      />
      {(error || hint) && (
        <Text variant="caption" color={error ? 'warn' : 'muted'}>
          {error ?? hint}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    ...type.body,
    color: colors.ink,
    backgroundColor: colors.cream2,
    borderWidth: 1.5,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 48,
  },
  multi: { minHeight: 96, textAlignVertical: 'top' },
});
