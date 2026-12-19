import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, radii, shadow, spacing } from '../theme';
import { IconButton } from './Button';
import { Txt } from './Text';

export function Screen({
  children,
  background = colors.paper,
  scroll = false,
  padded = true,
  bottomInset = true,
  style,
  contentContainerStyle,
  refreshControl,
}: {
  children: ReactNode;
  background?: string;
  scroll?: boolean;
  padded?: boolean;
  bottomInset?: boolean;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  refreshControl?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const padding = {
    paddingTop: insets.top,
    paddingBottom: bottomInset ? Math.max(insets.bottom, 10) : 0,
    backgroundColor: background,
    flex: 1,
  };
  if (scroll) {
    return (
      <View style={[padding, style]}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            { padding: padded ? spacing.xl : 0, paddingBottom: 40 },
            contentContainerStyle,
          ]}
          refreshControl={refreshControl as never}
        >
          {children}
        </ScrollView>
      </View>
    );
  }
  return (
    <View style={[padding, padded ? { paddingHorizontal: spacing.xl } : null, style]}>
      {children}
    </View>
  );
}

export function Header({
  title,
  subtitle,
  onBack,
  right,
  transparent,
}: {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  transparent?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
        backgroundColor: transparent ? 'transparent' : undefined,
      }}
    >
      {onBack ? <IconButton icon="chevronLeft" onPress={onBack} /> : null}
      <View style={{ flex: 1 }}>
        {title ? (
          <Txt variant="h3" numberOfLines={1}>
            {title}
          </Txt>
        ) : null}
        {subtitle ? (
          <Txt variant="small" color={colors.muted} numberOfLines={1}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function Card({
  children,
  style,
  padded = true,
  tone = 'card',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  tone?: 'card' | 'ink' | 'paper' | 'accent' | 'mint';
}) {
  const tones = {
    card: { background: colors.card, border: colors.line },
    ink: { background: colors.ink, border: colors.ink },
    paper: { background: colors.paperDim, border: colors.paperDim },
    accent: { background: colors.accentSoft, border: colors.accentSoft },
    mint: { background: colors.mintSoft, border: colors.mintSoft },
  }[tone];
  return (
    <View
      style={[
        {
          backgroundColor: tones.background,
          borderRadius: radii.xxl,
          borderWidth: 1,
          borderColor: tones.border,
          padding: padded ? spacing.xl : 0,
        },
        tone === 'card' ? shadow.card : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 1, backgroundColor: colors.line }, style]} />;
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
      <Txt variant="label" color={colors.muted}>
        {title}
      </Txt>
      {action}
    </View>
  );
}

export function KeyValue({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 9 }}>
      <Txt variant="small" color={colors.muted}>
        {label}
      </Txt>
      <Txt variant="small" color={valueColor ?? colors.ink} style={{ textAlign: 'right', flexShrink: 1, fontFamily: fonts.bodySemi }} numberOfLines={2}>
        {value}
      </Txt>
    </View>
  );
}
