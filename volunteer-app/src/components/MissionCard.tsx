import { View } from 'react-native';
import { colors, fonts, radii, shadow } from '../theme';
import type { Mission } from '../types';
import { childHeadline, timeAgo } from '../utils/format';
import { StatusPill } from './Badge';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { Txt } from './Text';

/** One mission in a list: status, who the child may be, where, and who is already responding. */
export function MissionCard({ mission, onPress, compact = false }: { mission: Mission; onPress: () => void; compact?: boolean }) {
  const claimed = mission.claimedBy;
  const ended = mission.status === 'reunited' || mission.status === 'cancelled';
  const age = mission.child.portfolio.approximateAge;
  const firstClothing = mission.child.portfolio.clothing[0];
  const shortLine = `${age ? age.replace(/^about\s+/i, '').replace(/\s*years?/i, 'y') : 'Child'}${
    firstClothing ? ` · ${firstClothing.colour ? `${firstClothing.colour} ` : ''}${firstClothing.item}` : ''
  }`;
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.985}
      accessibilityLabel={`Mission ${mission.child.zoneLabel ?? ''} ${mission.status}`}
      style={[
        {
          backgroundColor: colors.card,
          borderRadius: radii.xxl,
          borderWidth: 1,
          borderColor: colors.line,
          padding: compact ? 14 : 17,
          gap: compact ? 8 : 11,
        },
        shadow.subtle,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <StatusPill status={mission.status} compact />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {mission.demo ? (
            <View style={{ backgroundColor: colors.paperDim, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.pill }}>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 9, color: colors.muted, letterSpacing: 0.5 }}>DEMO</Txt>
            </View>
          ) : null}
          <Txt variant="tiny" color={colors.mutedLight}>
            {timeAgo(mission.createdAt)}
          </Txt>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: compact ? 34 : 40,
            height: compact ? 34 : 40,
            borderRadius: compact ? 17 : 20,
            backgroundColor: colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="heart" size={compact ? 16 : 18} color={colors.accent} strokeWidth={1.8} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt variant={compact ? 'title' : 'h3'} numberOfLines={compact ? 1 : 2}>
            {compact ? shortLine : childHeadline(mission.child.portfolio)}
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name="mapPin" size={12} color={colors.muted} strokeWidth={2} />
            <Txt variant="small" color={colors.muted} numberOfLines={1}>
              {mission.child.zoneLabel ?? 'Venue'} {mission.location ? '· location estimated' : ''}
            </Txt>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Txt style={{ fontFamily: fonts.displayBold, fontSize: 17, color: mission.matchScore >= 70 ? colors.mint : colors.amber }}>
            {Math.round(mission.matchScore)}
          </Txt>
          <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 8.5, color: colors.mutedLight, letterSpacing: 0.8 }}>MATCH</Txt>
        </View>
      </View>

      {claimed ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 9 }}>
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={ended ? 'check' : 'user'} size={11} color={colors.mint} strokeWidth={2.4} />
          </View>
          <Txt variant="tiny" color={colors.muted}>
            <Txt variant="tiny" style={{ fontFamily: fonts.bodyBold, color: colors.inkMuted }}>{claimed.name}</Txt>
            {ended ? (mission.status === 'reunited' ? ' reunited the child' : ' · mission cancelled') : ' is responding'}
          </Txt>
          <View style={{ flex: 1 }} />
          <Icon name="chevronRight" size={14} color={colors.mutedLight} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 9 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
          <Txt variant="tiny" color={colors.accent} style={{ fontFamily: fonts.bodySemi }}>
            Waiting for a responder
          </Txt>
          <View style={{ flex: 1 }} />
          <Icon name="chevronRight" size={14} color={colors.mutedLight} />
        </View>
      )}
    </PressableScale>
  );
}
