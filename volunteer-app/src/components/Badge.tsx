import { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import type { MissionStatus } from '../types';
import { colors, fonts, radii } from '../theme';
import { Txt } from './Text';

export const STATUS_META: Record<MissionStatus, { label: string; color: string; soft: string }> = {
  dispatched: { label: 'New match', color: colors.accent, soft: colors.accentSoft },
  accepted: { label: 'Accepted', color: colors.blue, soft: colors.blueSoft },
  en_route: { label: 'En route', color: colors.amber, soft: colors.amberSoft },
  arrived: { label: 'On scene', color: colors.amber, soft: colors.amberSoft },
  searching: { label: 'Searching', color: colors.purple, soft: colors.purpleSoft },
  child_found: { label: 'Child found', color: colors.mint, soft: colors.mintSoft },
  reuniting: { label: 'Reuniting', color: colors.mint, soft: colors.mintSoft },
  reunited: { label: 'Reunited', color: colors.mint, soft: colors.mintSoft },
  cancelled: { label: 'Cancelled', color: colors.muted, soft: colors.paperDim },
};

export function StatusPill({ status, compact = false }: { status: MissionStatus; compact?: boolean }) {
  const meta = STATUS_META[status];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: meta.soft,
        paddingHorizontal: compact ? 8 : 10,
        paddingVertical: compact ? 3 : 5,
        borderRadius: radii.pill,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: meta.color }} />
      <Txt style={{ fontFamily: fonts.bodyBold, fontSize: compact ? 10.5 : 11.5, color: meta.color, letterSpacing: 0.2 }}>{meta.label}</Txt>
    </View>
  );
}

export function Badge({
  label,
  color = colors.inkMuted,
  background = colors.paperDim,
  icon,
}: {
  label: string;
  color?: string;
  background?: string;
  icon?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: background, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill }}>
      {icon ? <Txt style={{ fontSize: 10 }}>{icon}</Txt> : null}
      <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 11, color }}>{label}</Txt>
    </View>
  );
}

/** A pulsing dot for live states (polling, dispatch listening). */
export function LiveDot({ color = colors.mint, size = 8 }: { color?: string; size?: number }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <View style={{ width: size * 2.4, height: size * 2.4, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: size * 2.4,
          height: size * 2.4,
          borderRadius: size * 1.2,
          backgroundColor: color,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.18, 0] }),
          transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
        }}
      />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}
