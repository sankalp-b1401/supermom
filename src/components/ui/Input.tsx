import type { LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { colors, ICON_STROKE, radii, type } from '@/theme/tokens';

import { Text, textStyle } from './Text';

export type InputProps = TextInputProps & {
  label?: string;
  error?: string;
  hint?: string;
  icon?: LucideIcon;
  /** Something at the end of the field (a clear or mic button). */
  right?: ReactNode;
  /** A lower field, for several short values in a list. */
  compact?: boolean;
  ref?: Ref<TextInputInstance>;
};

export function Input({ label, error, hint, icon: Icon, right, compact, style, onFocus, onBlur, ...rest }: InputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View>
      {label && (
        <Text variant="label" style={styles.label}>
          {label}
        </Text>
      )}
      <View
        style={[
          styles.field,
          rest.multiline && styles.multi,
          compact && styles.compact,
          { borderColor: error ? colors.danger : focused ? colors.maroon : colors.border },
        ]}>
        {Icon && <Icon size={19} strokeWidth={ICON_STROKE} color={colors.muted} />}
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.placeholder}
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
          style={textStyle(styles.input, rest.multiline && styles.multiInput, compact && styles.compactInput, style)}
        />
        {right}
      </View>
      {(error || hint) && (
        <Text variant="small" color={error ? 'danger' : 'muted'} style={styles.hint} accessibilityLiveRegion={error ? 'polite' : undefined}>
          {error ?? hint}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { marginBottom: 6 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    minHeight: 52,
  },
  compact: { minHeight: 38, paddingHorizontal: 12, borderRadius: 12 },
  compactInput: { paddingVertical: 6 },
  multi: { alignItems: 'flex-start' },
  input: {
    fontFamily: type.body.fontFamily,
    fontSize: type.body.fontSize,
    letterSpacing: type.body.letterSpacing,
    flex: 1,
    minWidth: 0,
    color: colors.ink,
    paddingHorizontal: 0,
    paddingVertical: 12,
    ...({ outlineStyle: 'none' } as object),
  },
  multiInput: { minHeight: 86, textAlignVertical: 'top', lineHeight: 21 },
  hint: { marginTop: 6 },
});
