import { ActivityIndicator, View } from 'react-native';
import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { colors, fonts, radii } from '../theme';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Txt } from './Text';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'success' | 'light';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, { background: string; text: string; border?: string }> = {
  primary: { background: colors.ink, text: colors.white },
  accent: { background: colors.accent, text: colors.white },
  secondary: { background: colors.card, text: colors.ink, border: colors.lineStrong },
  ghost: { background: 'transparent', text: colors.inkMuted },
  danger: { background: colors.danger, text: colors.white },
  success: { background: colors.mint, text: colors.white },
  light: { background: colors.white, text: colors.ink },
};

const SIZES: Record<ButtonSize, { height: number; padding: number; font: number; radius: number }> = {
  sm: { height: 40, padding: 14, font: 13, radius: radii.md },
  md: { height: 50, padding: 18, font: 15, radius: radii.lg },
  lg: { height: 58, padding: 22, font: 16, radius: radii.xl },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  loading,
  disabled,
  fullWidth = true,
  style,
  children,
}: {
  label?: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const v = VARIANTS[variant];
  const s = SIZES[size];
  const textColor = v.text;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      haptic={variant === 'accent' || variant === 'danger' ? 'medium' : 'light'}
      style={[
        {
          height: s.height,
          paddingHorizontal: s.padding,
          borderRadius: s.radius,
          backgroundColor: v.background,
          borderWidth: v.border ? 1 : 0,
          borderColor: v.border,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 9,
          width: fullWidth ? '100%' : undefined,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} size="small" />
      ) : (
        <>
          {icon ? <Icon name={icon} size={s.font + 5} color={textColor} strokeWidth={2} /> : null}
          {children ?? (
            <Txt style={{ fontFamily: fonts.bodySemi, fontSize: s.font, color: textColor }} numberOfLines={1}>
              {label}
            </Txt>
          )}
          {iconRight ? <Icon name={iconRight} size={s.font + 4} color={textColor} strokeWidth={2} /> : null}
        </>
      )}
    </PressableScale>
  );
}

/** Small circular icon button used in headers. */
export function IconButton({
  icon,
  onPress,
  color = colors.ink,
  background = colors.card,
  size = 42,
  border = true,
}: {
  icon: IconName;
  onPress?: () => void;
  color?: string;
  background?: string;
  size?: number;
  border?: boolean;
}) {
  return (
    <PressableScale
      onPress={onPress}
      haptic="light"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: background,
        borderWidth: border ? 1 : 0,
        borderColor: colors.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={20} color={color} strokeWidth={2} />
    </PressableScale>
  );
}

export function Dot({ color = colors.mint, size = 8 }: { color?: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}
