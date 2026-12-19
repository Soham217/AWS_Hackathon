import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Card, KeyValue } from '../components/Layout';
import { Txt } from '../components/Text';
import { useRouter } from '../navigation/routerContext';
import type { Route } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii } from '../theme';
import { childHeadline, clockTime } from '../utils/format';

function duration(from: string, to?: string): string {
  if (!to) return '—';
  const minutes = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function CompleteScreen({ route }: { route: Extract<Route, { name: 'complete' }> }) {
  const { reset, setTab, setMissionsFilter } = useRouter();
  const { missionById, venue } = useApp();
  const insets = useSafeAreaInsets();
  const id = route.id;
  const mission = missionById(id);

  return (
    <View style={{ flex: 1, backgroundColor: colors.ink, paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 20) }}>
      <StatusBar style="light" />
      <View style={{ flex: 1, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: 24 }}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <View style={{ width: 132, height: 132, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ position: 'absolute', width: 132, height: 132, borderRadius: 66, backgroundColor: 'rgba(15,169,126,0.13)' }} />
          <View style={{ position: 'absolute', width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(15,169,126,0.2)' }} />
          <View style={{ width: 66, height: 66, borderRadius: 33, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={34} color={colors.white} strokeWidth={2.6} />
          </View>
          <View style={{ position: 'absolute', top: 6, right: 12, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent }} />
          <View style={{ position: 'absolute', bottom: 16, left: 4, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.white, opacity: 0.6 }} />
        </View>
        <Txt variant="display" color={colors.white} align="center">Reunited.</Txt>
        <Txt variant="body" color="rgba(255,255,255,0.62)" align="center" style={{ maxWidth: 290, lineHeight: 22 }}>
          {mission ? childHeadline(mission.child.portfolio) : 'The child'} is back with their family. You made the hardest part of the night a little shorter.
        </Txt>
      </View>

      {mission ? (
        <Card style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8 }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="handshake" size={13} color={colors.mint} strokeWidth={2.2} />
            </View>
            <Txt variant="title">Mission summary</Txt>
          </View>
          <KeyValue label="Reunited at" value={mission.reunited ? clockTime(mission.reunited.at) : clockTime(new Date().toISOString())} />
          <KeyValue label="Response time" value={duration(mission.createdAt, mission.reunited?.at)} />
          <KeyValue label="Responder" value={mission.reunited?.byName ?? mission.claimedBy?.name ?? 'You'} />
          <KeyValue label="Reunification point" value={venue?.reunificationPoint?.label.en ?? 'Main Gate'} />
          <KeyValue label="Handover note" value={mission.reunited?.note ?? 'Handover complete'} />
        </Card>
      ) : null}

      <View style={{ gap: 10 }}>
        <Button
          label="Back to standby"
          variant="light"
          size="lg"
          icon="radio"
          onPress={() => { setTab('respond'); reset({ name: 'tabs' }); }}
        />
        <Button
          label="View my missions"
          variant="ghost"
          size="md"
          onPress={() => { setMissionsFilter('completed'); setTab('missions'); reset({ name: 'tabs' }); }}
          style={{ backgroundColor: 'transparent' }}
        >
          <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 14, color: 'rgba(255,255,255,0.6)' }}>View my missions</Txt>
        </Button>
        </View>
      </View>
    </View>
  );
}
