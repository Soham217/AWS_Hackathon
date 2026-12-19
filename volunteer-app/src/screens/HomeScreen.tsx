import { RefreshControl, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { LiveDot, StatusPill } from '../components/Badge';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/Feedback';
import { Icon, LogoMark } from '../components/Icon';
import { MissionCard } from '../components/MissionCard';
import { PressableScale } from '../components/PressableScale';
import { Radar } from '../components/Radar';
import { SectionTitle } from '../components/Layout';
import { Txt } from '../components/Text';
import { useRouter } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii, shadow } from '../theme';
import type { Mission, MissionStatus } from '../types';
import { childHeadline, greeting, timeAgo } from '../utils/format';
import { TAB_BAR_SPACE } from './TabShell';

const ACTIVE: MissionStatus[] = ['accepted', 'en_route', 'arrived', 'searching', 'child_found', 'reuniting'];
const PROGRESS: MissionStatus[] = ['accepted', 'en_route', 'arrived', 'searching', 'child_found', 'reuniting', 'reunited'];

function ProgressBar({ status }: { status: MissionStatus }) {
  const index = Math.max(0, PROGRESS.indexOf(status));
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {PROGRESS.map((step, i) => (
        <View
          key={step}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 2,
            backgroundColor: i <= index ? colors.accent : 'rgba(255,255,255,0.18)',
          }}
        />
      ))}
    </View>
  );
}

function StandbyCard({ zone, onOpenBoard, online }: { zone?: string; onOpenBoard: () => void; online: boolean }) {
  return (
    <View style={[{ backgroundColor: colors.ink, borderRadius: radii.xxl, padding: 22, overflow: 'hidden' }, shadow.card]}>
      <View style={{ position: 'absolute', right: -10, top: -6 }}>
        <Radar size={144} color={online ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.28)'} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <LiveDot color={online ? colors.mint : colors.amber} size={7} />
        <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 1.6, color: 'rgba(255,255,255,0.62)' }}>{online ? 'ON STANDBY' : 'OFFLINE'}</Txt>
      </View>
      <Txt variant="h2" color={colors.white} style={{ marginTop: 14, maxWidth: 230 }}>
        {online ? 'Listening for a dispatch.' : 'Reconnecting to the team.'}
      </Txt>
      <Txt variant="small" color="rgba(255,255,255,0.6)" style={{ marginTop: 6, maxWidth: 240, lineHeight: 19 }}>
        {online
          ? "The moment a coordinator confirms a match, the child's information lands here."
          : 'Your last known board stays here. New dispatches arrive as soon as the connection is back.'}
      </Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="mapPin" size={13} color={colors.accent} strokeWidth={2} />
          <Txt variant="tiny" color="rgba(255,255,255,0.72)">{zone ?? 'Venue'}</Txt>
        </View>
        <PressableScale onPress={onOpenBoard} haptic="light">
          <Txt variant="tiny" color={colors.white} style={{ fontFamily: fonts.bodySemi, textDecorationLine: 'underline', textDecorationColor: 'rgba(255,255,255,0.3)' }}>
            Open the board
          </Txt>
        </PressableScale>
      </View>
    </View>
  );
}

function ActiveMissionCard({ mission, onOpen }: { mission: Mission; onOpen: () => void }) {
  return (
    <View style={[{ backgroundColor: colors.ink, borderRadius: radii.xxl, padding: 22 }, shadow.lifted]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 1.6, color: 'rgba(255,255,255,0.55)' }}>YOUR ACTIVE MISSION</Txt>
        <StatusPill status={mission.status} compact />
      </View>
      <Txt variant="h2" color={colors.white} style={{ marginTop: 13 }} numberOfLines={2}>
        {childHeadline(mission.child.portfolio)}
      </Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 7 }}>
        <Icon name="mapPin" size={13} color={colors.accent} strokeWidth={2} />
        <Txt variant="small" color="rgba(255,255,255,0.68)">
          {mission.child.zoneLabel ?? 'Venue'}
        </Txt>
      </View>
      <View style={{ marginTop: 18, marginBottom: 16 }}>
        <ProgressBar status={mission.status} />
      </View>
      <Button label="Open mission" variant="light" iconRight="arrowRight" onPress={onOpen} />
    </View>
  );
}

export function HomeScreen() {
  const { session, missions, venue, refreshing, refresh, online, syncError, lastSyncAt } = useApp();
  const { setTab, setMissionsFilter, push } = useRouter();
  const insets = useSafeAreaInsets();
  if (!session) return null;
  const me = session.volunteer;
  const active = missions.find((m) => m.claimedBy?.volunteerId === me.volunteerId && ACTIVE.includes(m.status));
  const available = missions.filter((m) => m.status === 'dispatched' && !m.claimedBy);
  const others = missions.filter((m) => m !== active && !available.includes(m));
  const unclaimed = available[0];
  const zone = venue?.zones.find((z) => z.id === active?.child.zoneId);
  const board = [...available, ...others].filter((m) => m !== active).slice(0, 4);

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: TAB_BAR_SPACE + 18, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} tintColor={colors.ink} colors={[colors.ink]} />}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <LogoMark size={32} />
            <View>
              <Txt style={{ fontFamily: fonts.display, fontSize: 15.5, letterSpacing: -0.2 }}>SafeHaven</Txt>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 8.5, color: colors.muted, letterSpacing: 1.8 }}>RESPONDER</Txt>
            </View>
          </View>
          <PressableScale onPress={() => setTab('profile')} haptic="light" accessibilityLabel="Open profile">
            <View>
              <Avatar name={me.name} size={40} />
              <View
                style={{
                  position: 'absolute',
                  right: -1,
                  bottom: -1,
                  width: 13,
                  height: 13,
                  borderRadius: 7,
                  borderWidth: 2.5,
                  borderColor: colors.paper,
                  backgroundColor: me.availability === 'available' ? colors.mint : me.availability === 'busy' ? colors.amber : colors.mutedLight,
                }}
              />
            </View>
          </PressableScale>
        </View>

        <View style={{ marginTop: 24, marginBottom: 18 }}>
          <Txt variant="h1">
            {greeting()},{'\n'}
            {me.name.split(' ')[0]}.
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 8 }}>
            <LiveDot color={!online ? colors.mutedLight : me.availability === 'available' ? colors.mint : colors.amber} size={7} />
            <Txt variant="small" color={colors.muted}>
              {!online
                ? 'Offline · retrying'
                : me.availability === 'available'
                  ? 'On duty and listening'
                  : me.availability === 'busy'
                    ? 'Busy on a mission'
                    : 'Off duty'}
            </Txt>
          </View>
        </View>

        {syncError && !online ? (
          <View style={{ marginBottom: 14 }}>
            <ErrorBanner message={`${syncError}. Showing the last known board.`} onRetry={() => void refresh(true)} />
          </View>
        ) : null}

        {active ? (
          <ActiveMissionCard mission={active} onOpen={() => push({ name: 'mission', id: active.missionId })} />
        ) : unclaimed ? (
          <PressableScale onPress={() => push({ name: 'mission', id: unclaimed.missionId })} scaleTo={0.985} style={[{ backgroundColor: colors.accent, borderRadius: radii.xxl, padding: 22 }, shadow.lifted]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 1.6, color: 'rgba(255,255,255,0.8)' }}>NEW MATCH · NEEDS A RESPONDER</Txt>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.white }} />
            </View>
            <Txt variant="h2" color={colors.white} style={{ marginTop: 12 }} numberOfLines={2}>
              {childHeadline(unclaimed.child.portfolio)}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 7 }}>
              <Icon name="mapPin" size={13} color="rgba(255,255,255,0.9)" strokeWidth={2} />
              <Txt variant="small" color="rgba(255,255,255,0.85)">{unclaimed.child.zoneLabel ?? 'Venue'} · match {Math.round(unclaimed.matchScore)}</Txt>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16 }}>
              <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 13.5, color: colors.white }}>Review the match</Txt>
              <Icon name="arrowRight" size={16} color={colors.white} strokeWidth={2.2} />
            </View>
          </PressableScale>
        ) : (
          <StandbyCard zone={venue?.reunificationPoint?.label.en ?? zone?.label.en} onOpenBoard={() => { setMissionsFilter('active'); setTab('missions'); }} online={online} />
        )}

        <View style={{ marginTop: 26 }}>
          <SectionTitle
            title="Response board"
            action={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <LiveDot color={online ? colors.mint : colors.mutedLight} size={6} />
                <Txt variant="tiny" color={colors.muted}>{online ? 'Live' : 'Offline'}</Txt>
              </View>
            }
          />
          {board.length ? (
            <View style={{ gap: 10 }}>
              {board.map((mission) => (
                <MissionCard key={mission.missionId} mission={mission} onPress={() => push({ name: 'mission', id: mission.missionId })} compact />
              ))}
            </View>
          ) : (
            <View style={{ backgroundColor: colors.card, borderRadius: radii.xxl, borderWidth: 1, borderColor: colors.line, padding: 20, alignItems: 'center', gap: 7 }}>
              <Icon name="users" size={22} color={colors.muted} strokeWidth={1.7} />
              <Txt variant="title">No other missions right now</Txt>
              <Txt variant="small" color={colors.muted} align="center">
                The board updates every few seconds. Keep the app open.
              </Txt>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20 }}>
          <Icon name="clock" size={12} color={colors.mutedLight} />
          <Txt variant="tiny" color={colors.mutedLight}>
            {!online ? 'Offline · retrying every 5 s' : lastSyncAt ? `Updated ${timeAgo(new Date(lastSyncAt).toISOString())} · polls every 5 s` : 'Polls every 5 seconds'}
          </Txt>
        </View>
      </ScrollView>
    </View>
  );
}
