import { Text } from 'react-native';
import type { ReactNode } from 'react';
import type { StyleProp, TextProps, TextStyle } from 'react-native';
import { colors, fonts } from '../theme';

export type TextVariant = 'display' | 'h1' | 'h2' | 'h3' | 'title' | 'body' | 'bodyLong' | 'small' | 'tiny' | 'label' | 'mono';

const VARIANTS: Record<TextVariant, TextStyle> = {
  display: { fontFamily: fonts.displayBold, fontSize: 36, lineHeight: 40, letterSpacing: -1.2 },
  h1: { fontFamily: fonts.displayBold, fontSize: 28, lineHeight: 32, letterSpacing: -0.8 },
  h2: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, letterSpacing: -0.5 },
  h3: { fontFamily: fonts.display, fontSize: 18, lineHeight: 23, letterSpacing: -0.3 },
  title: { fontFamily: fonts.bodySemi, fontSize: 16, lineHeight: 21, letterSpacing: -0.1 },
  body: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22 },
  bodyLong: { fontFamily: fonts.body, fontSize: 15, lineHeight: 24 },
  small: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19 },
  tiny: { fontFamily: fonts.bodyMedium, fontSize: 11.5, lineHeight: 16, letterSpacing: 0.1 },
  label: { fontFamily: fonts.bodyBold, fontSize: 11, lineHeight: 14, letterSpacing: 1.3, textTransform: 'uppercase' },
  mono: { fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 18, letterSpacing: 0.3 },
};

export function Txt({
  variant = 'body',
  color = colors.ink,
  align,
  children,
  style,
  ...rest
}: {
  variant?: TextVariant;
  color?: string;
  align?: TextStyle['textAlign'];
  children?: ReactNode;
  style?: StyleProp<TextStyle>;
} & Omit<TextProps, 'style' | 'children'>) {
  return (
    <Text {...rest} style={[VARIANTS[variant], { color }, align ? { textAlign: align } : null, style]}>
      {children}
    </Text>
  );
}
