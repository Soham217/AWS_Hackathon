import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { LiveDot, STATUS_META, StatusPill } from '../components/Badge';
import { Button } from '../components/Button';
import { ErrorBanner, EmptyState } from '../components/Feedback';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Card, Divider, Header, SectionTitle } from '../components/Layout';
import { ScoreRing } from '../components/ScoreRing';
import { Txt } from '../components/Text';
import { VenueMap } from '../components/VenueMap';
import { useRouter } from '../navigation/routerContext';
import type { Route } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii, shadow } from '../theme';
import type { Mission, MissionStatus } from '../types';
import { clockTime, distanceMeters, mapsUrl, shortDistance, timeAgo } from '../utils/format';

const NEXT_ACTION: Partial<Record<MissionStatus, { label: string; status?: MissionStatus; screen?: 'found' | 'reunite'; icon: IconName; variant?: 'primary' | 'accent' | 'success' }>> = {
  accepted: { label: "I'm on my way", status: 'en_route', icon: 'navigation' },
  en_route: { label: "I've arrived", status: 'arrived', icon: 'mapPin' },
  arrived: { label: 'Start searching', status: 'searching', icon: 'search' },
  searching: { label: 'I found the child', screen: 'found', icon: 'heart', variant: 'accent' },
  child_found: { label: 'Go to reunification', screen: 'reunite', icon: 'route', variant: 'success' },
  reuniting: { label: 'Confirm handover', screen: 'reunite', icon: 'handshake', variant: 'success' },
};

function InfoChip({ icon, label, tone = colors.inkMuted, bg = colors.paperDim }: { icon?: IconName; label: string; tone?: string; bg?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: bg, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 6 }}>
      {icon ? <Icon name={icon} size={12} color={tone} strokeWidth={2} /> : null}
      <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12, color: tone }}>{label}</Txt>
    </View>
  );
}

function MatchAttribute({ name, expected, observed, match }: { name: string; expected: string; observed: string; match: boolean | 'unknown' }) {
  const tone = match === true ? colors.mint : match === false ? colors.danger : colors.amber;
  const icon: IconName = match === true ? 'check' : match === false ? 'x' : 'info';
  const soft = match === true ? colors.mintSoft : match === false ? colors.dangerSoft : colors.amberSoft;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 8 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: soft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={11} color={tone} strokeWidth={2.6} />
      </View>
      <View style={{ flex: 1 }}>
        <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12.5, textTransform: 'capitalize' }}>{name}</Txt>
        <Txt variant="tiny" color={colors.muted} numberOfLines={1}>
          expected {expected} · seen {observed}
        </Txt>
      </View>
    </View>
  );
}

function Timeline({ mission }: { mission: Mission }) {
  const events = [...mission.history].reverse();
  return (
    <View>
      {events.map((event, i) => {
        const meta = STATUS_META[event.status];
        const last = i === events.length - 1;
        return (
          <View key={`${event.at}-${i}`} style={{ flexDirection: 'row', gap: 11 }}>
            <View style={{ alignItems: 'center', width: 18 }}>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: meta.color, marginTop: 4 }} />
              {!last ? <View style={{ flex: 1, width: 1.5, backgroundColor: colors.line, marginVertical: 3 }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 13 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 13 }}>{meta.label}</Txt>
                <Txt variant="tiny" color={colors.mutedLight}>{clockTime(event.at)}</Txt>
              </View>
              {event.byName ? <Txt variant="tiny" color={colors.muted}>by {event.byName}</Txt> : null}
              {event.note ? <Txt variant="small" color={colors.muted} style={{ marginTop: 2 }}>{event.note}</Txt> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function MissionScreen({ route }: { route: Extract<Route, { name: 'mission' }> }) {
  const { push, back } = useRouter();
  const { missionById, venue, session, claim, advance, loadMission } = useApp();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = route.id;
  const mission = missionById(id);
  const [frameUrl, setFrameUrl] = useState(mission?.frameUrl);
  const [frameBroken, setFrameBroken] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [loadingMission, setLoadingMission] = useState(false);
  const [triedLoad, setTriedLoad] = useState(false);

  // A mission that left the active list (completed by someone else, cancelled) is fetched once by id
  // so the screen shows its real final state instead of a dead end.
  useEffect(() => {
    if (mission || triedLoad) return;
    let cancelled = false;
    setLoadingMission(true);
    void loadMission(id).finally(() => {
      if (!cancelled) {
        setLoadingMission(false);
        setTriedLoad(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mission, triedLoad, id, loadMission]);

  useEffect(() => {
    if (!frameUrl && mission?.frameUrl) setFrameUrl(mission.frameUrl);
  }, [mission?.frameUrl, frameUrl]);

  if (!mission) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.paper }}>
        <StatusBar style="dark" />
        <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 20 }}>
          <Header onBack={back} title="Mission" />
          {loadingMission ? (
            <View style={{ marginTop: 60, alignItems: 'center', gap: 10 }}>
              <ActivityIndicator color={colors.ink} />
              <Txt variant="small" color={colors.muted}>Loading the mission…</Txt>
            </View>
          ) : (
            <Card style={{ marginTop: 24 }}>
              <EmptyState
                icon="search"
                title="This mission is no longer on the board"
                body="It may have been completed or cancelled by the coordinator."
                actionLabel="Back to missions"
                onAction={back}
              />
            </Card>
          )}
        </View>
      </View>
    );
  }

  const me = session!.volunteer;
  const mine = mission.claimedBy?.volunteerId === me.volunteerId;
  const action = NEXT_ACTION[mission.status];
  const meeting = venue?.reunificationPoint;
  const focus = mission.location ?? mission.child.lastSeen;
  const zone = venue?.zones.find((z) => z.id === mission.child.zoneId);
  const distance = focus && meeting ? distanceMeters(focus, meeting) : undefined;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the mission');
    } finally {
      setBusy(false);
    }
  };

  const primary = async () => {
    if (!action) return;
    if (action.screen) {
      push({ name: action.screen, id: mission.missionId });
      return;
    }
    if (action.status) await run(() => advance(mission.missionId, action.status!));
  };

  const portfolio = mission.child.portfolio;
  // One chip per fact: the backpack also appears in otherDetails in some Portfolios.
  const chips: { label: string; accent?: boolean }[] = [];
  const addChip = (label: string | null | undefined, accent = false) => {
    if (!label) return;
    const key = label.trim().toLowerCase();
    if (!key || chips.some((c) => c.label.trim().toLowerCase() === key)) return;
    chips.push({ label: label.trim(), accent });
  };
  portfolio.clothing.forEach((c) => addChip(c.colour ? `${c.colour} ${c.item}` : c.item, true));
  if (portfolio.backpack.present) addChip(portfolio.backpack.colour ? `${portfolio.backpack.colour} backpack` : 'backpack');
  if (portfolio.hair) addChip(`${portfolio.hair} hair`);
  addChip(portfolio.heightCue);
  portfolio.otherDetails.forEach((d) => addChip(d));
  const distanceLabel = distance === undefined ? undefined : distance < 15 ? 'at the reunification point' : `${shortDistance(distance)} to reunification`;

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style="dark" />
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}>
        <Header
          onBack={back}
          title="Mission"
          subtitle={`Dispatched ${timeAgo(mission.createdAt)}${mission.demo ? ' · demo data' : ''}`}
          right={<StatusPill status={mission.status} compact />}
        />
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 24, gap: 14, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }} showsVerticalScrollIndicator={false}>
        {error ? <ErrorBanner message={error} /> : null}

        {/* Match summary */}
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <ScoreRing score={mission.matchScore} size={86} />
          <View style={{ flex: 1, gap: 5 }}>
            <Txt variant="title">Match confidence</Txt>
            <Txt variant="small" color={colors.muted}>
              {mission.attributes.filter((a) => a.match === true).length} of {mission.attributes.length} attributes match
              {mission.location ? ` · drone estimate ±${Math.round(mission.location.errorRadiusMeters)} m` : ''}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
              <LiveDot color={STATUS_META[mission.status].color} size={6} />
              <Txt variant="tiny" color={STATUS_META[mission.status].color} style={{ fontFamily: fonts.bodyBold }}>
                {STATUS_META[mission.status].label.toUpperCase()}
              </Txt>
            </View>
          </View>
        </Card>

        {/* Child */}
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {frameUrl && !frameBroken ? (
            <View>
              <Image
                source={{ uri: frameUrl }}
                style={{ width: '100%', height: 168, backgroundColor: colors.paperDim }}
                resizeMode="cover"
                onLoadEnd={() => setFrameLoaded(true)}
                onError={() => setFrameBroken(true)}
              />
              {!frameLoaded ? (
                <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 168, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  <ActivityIndicator color={colors.muted} />
                  <Txt variant="tiny" color={colors.muted}>Loading the drone frame…</Txt>
                </View>
              ) : null}
              <View style={{ position: 'absolute', left: 12, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(12,26,20,0.72)', paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill }}>
                <Icon name="camera" size={11} color={colors.white} strokeWidth={2} />
                <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 10.5, color: colors.white }}>Drone match frame</Txt>
              </View>
            </View>
          ) : (
            <View style={{ height: 104, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', gap: 5, overflow: 'hidden' }}>
              <View style={{ position: 'absolute', width: 190, height: 190, borderRadius: 95, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' }} />
              <View style={{ position: 'absolute', width: 124, height: 124, borderRadius: 62, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' }} />
              <View style={{ position: 'absolute', width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,107,61,0.10)' }} />
              <Icon name="heart" size={22} color={colors.accent} strokeWidth={1.8} />
              <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>No drone frame attached</Txt>
            </View>
          )}
          <View style={{ padding: 18, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Txt variant="h2" style={{ flex: 1 }}>
                {portfolio.approximateAge ? `About ${portfolio.approximateAge.replace(/^about\s+/i, '')}` : 'Missing child'}
              </Txt>
              <View style={{ backgroundColor: colors.blueSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill }}>
                <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, color: colors.blue }}>{portfolio.language === 'hi' ? 'हिंदी' : 'ENGLISH'}</Txt>
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {chips.map((chip, i) => (
                <InfoChip
                  key={`${chip.label}-${i}`}
                  label={chip.label}
                  {...(chip.accent ? { bg: colors.accentSoft, tone: colors.accentPressed } : {})}
                />
              ))}
            </View>
            <View style={{ backgroundColor: colors.paper, borderRadius: radii.lg, padding: 12, marginTop: 2 }}>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 9.5, letterSpacing: 1.2, color: colors.muted }}>PARENT&apos;S WORDS</Txt>
              <Txt variant="small" color={colors.inkMuted} style={{ marginTop: 4, fontStyle: 'italic', lineHeight: 20 }}>
                “{portfolio.originalText}”
              </Txt>
            </View>
          </View>
        </Card>

        {/* Evidence */}
        {mission.attributes.length || mission.reasoning ? (
          <Card>
            <SectionTitle title="Why this match" />
            {mission.attributes.map((a, i) => (
              <View key={`${a.name}-${i}`}>
                <MatchAttribute {...a} />
                {i < mission.attributes.length - 1 ? <Divider /> : null}
              </View>
            ))}
            {mission.reasoning ? (
              <View style={{ backgroundColor: colors.paper, borderRadius: radii.lg, padding: 12, marginTop: 8 }}>
                <Txt variant="small" color={colors.inkMuted} style={{ lineHeight: 20 }}>
                  {mission.reasoning}
                </Txt>
              </View>
            ) : null}
          </Card>
        ) : null}

        {/* Location */}
        <Card padded={false} style={{ overflow: 'hidden' }}>
          <View style={{ padding: 18, paddingBottom: 10 }}>
            <SectionTitle title="Where" />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Txt variant="title">{mission.child.zoneLabel ?? zone?.label.en ?? 'Last seen area'}</Txt>
                <Txt variant="tiny" color={colors.muted}>
                  {mission.location ? `Drone estimate · ±${Math.round(mission.location.errorRadiusMeters)} m` : 'Zone from the parent report'}
                  {distanceLabel ? ` · ${distanceLabel}` : ''}
                </Txt>
              </View>
              {focus ? (
                <Button
                  label="Directions"
                  variant="secondary"
                  size="sm"
                  icon="navigation"
                  fullWidth={false}
                  onPress={() => void Linking.openURL(mapsUrl(focus.lat, focus.lng, mission.child.zoneLabel ?? 'Child location'))}
                />
              ) : null}
            </View>
          </View>
          <VenueMap zones={venue?.zones ?? []} focus={focus} meeting={meeting} zoneId={mission.child.zoneId} height={180} />
        </Card>

        {/* Responder */}
        {mission.claimedBy ? (
          <Card>
            <SectionTitle title="Responder" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={mission.claimedBy.name} size={42} />
              <View style={{ flex: 1 }}>
                <Txt variant="title">{mission.claimedBy.name}{mine ? ' (you)' : ''}</Txt>
                <Txt variant="tiny" color={colors.muted} style={{ textTransform: 'capitalize' }}>{mission.claimedBy.role} · {mission.claimedBy.phone}</Txt>
              </View>
              {!mine ? (
                <Button label="Call" variant="secondary" size="sm" icon="phone" fullWidth={false} onPress={() => void Linking.openURL(`tel:${mission.claimedBy!.phone.replace(/\s/g, '')}`)} />
              ) : null}
            </View>
          </Card>
        ) : null}

        {/* Found / reunited summary */}
        {mission.found ? (
          <Card tone="mint">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="check" size={15} color={colors.white} strokeWidth={2.6} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="title" color={colors.ink}>Child found</Txt>
                <Txt variant="tiny" color={colors.inkMuted}>{clockTime(mission.found.at)} · {mission.found.byName}</Txt>
              </View>
            </View>
            <Txt variant="small" color={colors.inkMuted} style={{ marginTop: 8 }}>{mission.found.note}</Txt>
          </Card>
        ) : null}

        {mission.reunited ? (
          <Card tone="mint">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="handshake" size={15} color={colors.white} strokeWidth={2.4} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="title" color={colors.ink}>Reunited</Txt>
                <Txt variant="tiny" color={colors.inkMuted}>{clockTime(mission.reunited.at)} · {mission.reunited.byName}</Txt>
              </View>
            </View>
            <Txt variant="small" color={colors.inkMuted} style={{ marginTop: 8 }}>{mission.reunited.note}</Txt>
          </Card>
        ) : null}

        {/* Timeline */}
        <Card>
          <SectionTitle title="Mission timeline" />
          <Timeline mission={mission} />
        </Card>
      </ScrollView>

      {/* Footer action */}
      <View style={[{ borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card }, shadow.card]}>
        <View style={{ width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) }}>
          {mission.status === 'reunited' || mission.status === 'cancelled' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12 }}>
            <Icon name={mission.status === 'reunited' ? 'badge' : 'x'} size={18} color={mission.status === 'reunited' ? colors.mint : colors.muted} />
            <Txt variant="title" color={mission.status === 'reunited' ? colors.mint : colors.muted}>
              {mission.status === 'reunited' ? 'Mission complete · thank you' : 'Mission cancelled'}
            </Txt>
          </View>
        ) : !mission.claimedBy ? (
          <Button
            label="Accept mission"
            variant="accent"
            size="lg"
            icon="heart"
            loading={busy}
            onPress={() => void run(() => claim(mission.missionId))}
          />
        ) : !mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 10 }}>
            <Icon name="user" size={15} color={colors.muted} />
            <Txt variant="small" color={colors.muted}>Accepted by {mission.claimedBy.name} · you can still follow the timeline</Txt>
          </View>
        ) : action ? (
          <Button
            label={action.label}
            variant={action.variant ?? 'primary'}
            size="lg"
            icon={action.icon}
            loading={busy}
            onPress={() => void primary()}
          />
        ) : (
          <Txt variant="small" color={colors.muted} align="center" style={{ paddingVertical: 12 }}>No action needed right now.</Txt>
        )}
        </View>
      </View>
    </View>
  );
}
