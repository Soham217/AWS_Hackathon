import { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { colors, fonts, radii, spacing } from '../theme';
import { Button } from './Button';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { Txt } from './Text';

export function EmptyState({
  icon = 'radio',
  title,
  body,
  actionLabel,
  onAction,
  tone = 'mint',
}: {
  icon?: IconName;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'mint' | 'accent' | 'ink';
}) {
  const color = tone === 'accent' ? colors.accent : tone === 'ink' ? colors.ink : colors.mint;
  const soft = tone === 'accent' ? colors.accentSoft : tone === 'ink' ? colors.paperDim : colors.mintSoft;
  return (
    <View style={{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 12, gap: 10 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: soft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}>
        <Icon name={icon} size={28} color={color} strokeWidth={1.7} />
      </View>
      <Txt variant="h3" align="center">
        {title}
      </Txt>
      <Txt variant="small" color={colors.muted} align="center" style={{ maxWidth: 280, lineHeight: 20 }}>
        {body}
      </Txt>
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} variant="secondary" size="sm" style={{ marginTop: 8, alignSelf: 'center' }} fullWidth={false} /> : null}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: colors.dangerSoft,
        borderRadius: radii.lg,
        padding: 12,
      }}
    >
      <Icon name="alert" size={18} color={colors.danger} strokeWidth={2} />
      <Txt variant="small" color={colors.danger} style={{ flex: 1 }}>
        {message}
      </Txt>
      {onRetry ? (
        <Txt variant="small" color={colors.danger} onPress={onRetry} style={{ fontFamily: fonts.bodyBold }}>
          Retry
        </Txt>
      ) : null}
    </View>
  );
}

export function Skeleton({ height = 16, width = '100%', radius = 8, style }: { height?: number; width?: number | `${number}%`; radius?: number; style?: object }) {
  const opacity = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={[{ height, width, borderRadius: radius, backgroundColor: colors.paperDim, opacity }, style]} />;
}

export function LoadingCard() {
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: radii.xxl, padding: spacing.xl, gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Skeleton height={44} width={44} radius={22} />
        <View style={{ flex: 1, gap: 7 }}>
          <Skeleton height={13} width="55%" />
          <Skeleton height={11} width="35%" />
        </View>
      </View>
      <Skeleton height={12} />
      <Skeleton height={12} width="80%" />
    </View>
  );
}
