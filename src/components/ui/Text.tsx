import { Text as RNText, type TextProps } from 'react-native';

import { colors, type ColorName, type, type TypeVariant } from '@/theme/tokens';

export type AppTextProps = TextProps & {
  variant?: TypeVariant;
  color?: ColorName;
  align?: 'left' | 'center' | 'right';
};

/** All text in the app goes through this, so the type scale lives in one place. */
export function Text({ variant = 'body', color = 'ink', align, style, ...rest }: AppTextProps) {
  return (
    <RNText
      {...rest}
      style={[type[variant], { color: colors[color] }, align && { textAlign: align }, style]}
    />
  );
}
