import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveDot } from '../components/Badge';
import { EmptyState, ErrorBanner } from '../components/Feedback';
import { MissionCard } from '../components/MissionCard';
import { Txt } from '../components/Text';
import { Segmented } from '../components/Field';
import { useRouter } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, radii } from '../theme';
import { TAB_BAR_SPACE } from './TabShell';

function Stat({ value, label, tone }: { value: string | number; label: string; tone: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.card, borderRadius: radii.xl, borderWidth: 1, borderColor: colors.line, paddingVertical: 13, paddingHorizontal: 10, alignItems: 'center', gap: 2 }}>
      <Txt style={{ fontFamily: fonts.displayBold, fontSize: 22, color: tone }}>{value}</Txt>
      <Txt variant="tiny" color={colors.muted} align="center" numberOfLines={1}>{label}</Txt>
    </View>
  );
}

export function MissionsScreen() {
  const { session, missions, history, syncing, refresh, loadHistory, online, syncError } = useApp();
  const { push } = useRouter();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'active' | 'completed'>('active');
  const me = session!.volunteer;

  useEffect(() => {
    if (tab === 'completed') void loadHistory();
  }, [tab, loadHistory]);

  const mine = missions.filter((m) => m.claimedBy?.volunteerId === me.volunteerId);
  const waiting = missions.filter((m) => m.status === 'dispatched' && !m.claimedBy);
  const reunited = history.filter((m) => m.status === 'reunited');
  const list = tab === 'active' ? missions : history;

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: TAB_BAR_SPACE + 18 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void (tab === 'completed' ? loadHistory() : refresh())} tintColor={colors.ink} colors={[colors.ink]} />}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <Txt variant="h1">Missions</Txt>
            <Txt variant="small" color={colors.muted} style={{ marginTop: 3 }}>Everything the drone team sends your way.</Txt>
          </View>
          <LiveDot color={online ? colors.mint : colors.mutedLight} size={8} />
        </View>

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}>
          <Stat value={mine.length} label="Yours now" tone={colors.ink} />
          <Stat value={waiting.length} label="Need someone" tone={colors.accent} />
          <Stat value={reunited.length || 0} label="Reunited" tone={colors.mint} />
        </View>

        {syncError && !online ? <View style={{ marginTop: 14 }}><ErrorBanner message={syncError} onRetry={() => void refresh()} /></View> : null}

        <View style={{ marginTop: 16, marginBottom: 14 }}>
          <Segmented
            options={[
              { value: 'active', label: `Active${missions.length ? ` · ${missions.length}` : ''}` },
              { value: 'completed', label: 'Completed' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>

        {list.length ? (
          <View style={{ gap: 10 }}>
            {list.map((mission) => (
              <MissionCard key={mission.missionId} mission={mission} onPress={() => push({ name: 'mission', id: mission.missionId })} />
            ))}
          </View>
        ) : tab === 'active' ? (
          <View style={{ backgroundColor: colors.card, borderRadius: radii.xxl, borderWidth: 1, borderColor: colors.line }}>
            <EmptyState
              icon="radio"
              title="The board is quiet"
              body="New matches from the drone team appear here automatically. You can also check the console's response board."
            />
          </View>
        ) : (
          <View style={{ backgroundColor: colors.card, borderRadius: radii.xxl, borderWidth: 1, borderColor: colors.line }}>
            <EmptyState
              icon="badge"
              title="No completed missions yet"
              body="Missions you finish (reunited or cancelled) are kept here as your response history."
              tone="ink"
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}
