import { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { ErrorBanner, EmptyState } from '../components/Feedback';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Card, Divider, Header, SectionTitle } from '../components/Layout';
import { PressableScale } from '../components/PressableScale';
import { Txt } from '../components/Text';
import { VenueMap } from '../components/VenueMap';
import { useRouter } from '../navigation/routerContext';
import type { Route } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii } from '../theme';
import { childHeadline, distanceMeters, mapsUrl, shortDistance } from '../utils/format';

const STEPS: { key: string; label: string; icon: IconName }[] = [
  { key: 'found', label: 'Child found', icon: 'check' },
  { key: 'walk', label: 'Walk to the point', icon: 'route' },
  { key: 'handover', label: 'Handover', icon: 'handshake' },
];

const CHECKLIST = [
  'The child stays with me the whole way',
  'I have the child’s belongings (bag, toy, jacket)',
  'A coordinator has verified the guardian at the point',
];

export function ReuniteScreen({ route }: { route: Extract<Route, { name: 'reunite' }> }) {
  const { back, replace } = useRouter();
  const { missionById, venue, advance, showToast } = useApp();
  const insets = useSafeAreaInsets();
  const id = route.id;
  const mission = missionById(id);
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState<boolean[]>([false, false, false]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!mission) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top + 10, paddingHorizontal: 20 }}>
        <StatusBar style="dark" />
        <Header onBack={back} title="Reunification" />
        <Card style={{ marginTop: 24 }}>
          <EmptyState icon="search" title="This mission is no longer available" body="The coordinator may have cancelled it, or another responder finished it." actionLabel="Go back" onAction={back} />
        </Card>
      </View>
    );
  }

  const meeting = venue?.reunificationPoint;
  const focus = mission.found?.location ?? mission.location ?? mission.child.lastSeen;
  const distance = focus && meeting ? distanceMeters(focus, meeting) : undefined;
  const stepIndex = mission.status === 'reuniting' ? 2 : 1;
  const allChecked = checked.every(Boolean);

  const arrive = async () => {
    setBusy(true);
    setError(null);
    try {
      await advance(id, 'reuniting', { note: note.trim() || 'At the reunification point with the child' });
      showToast('Coordinator can see you are at the reunification point.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the mission');
    } finally {
      setBusy(false);
    }
  };

  const handover = async () => {
    setBusy(true);
    setError(null);
    try {
      await advance(id, 'reunited', { note: note.trim() ? `Handover complete. ${note.trim()}` : 'Handover complete at the reunification point' });
      replace({ name: 'complete', id });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm the handover');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style="dark" />
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}>
        <Header onBack={back} title="Reunification" subtitle={childHeadline(mission.child.portfolio)} />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 14, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {error ? <ErrorBanner message={error} /> : null}

        {/* Steps */}
        <Card>
          {STEPS.map((step, i) => {
            const done = i < stepIndex;
            const current = i === stepIndex;
            return (
              <View key={step.key}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 7 }}>
                  <View
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 15,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: done ? colors.mint : current ? colors.ink : colors.paperDim,
                    }}
                  >
                    <Icon name={done ? 'check' : step.icon} size={14} color={done || current ? colors.white : colors.muted} strokeWidth={2.4} />
                  </View>
                  <Txt variant="title" color={done ? colors.mint : current ? colors.ink : colors.muted} style={{ flex: 1 }}>{step.label}</Txt>
                  {done ? <Txt variant="tiny" color={colors.mint}>DONE</Txt> : current ? <Txt variant="tiny" color={colors.accent} style={{ fontFamily: fonts.bodyBold }}>NOW</Txt> : null}
                </View>
                {i < STEPS.length - 1 ? <View style={{ width: 1.5, height: 10, backgroundColor: colors.line, marginLeft: 14 }} /> : null}
              </View>
            );
          })}
        </Card>

        {/* Meeting point */}
        <Card padded={false} style={{ overflow: 'hidden' }}>
          <View style={{ padding: 18, paddingBottom: 10 }}>
            <SectionTitle title="Reunification point" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="flag" size={18} color={colors.mint} strokeWidth={2} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="title">{meeting?.label.en ?? 'Main Gate help desk'}</Txt>
                <Txt variant="tiny" color={colors.muted}>
                  {meeting ? 'Volunteer hub · coordinator on site' : 'Ask a coordinator for the meeting point'}
                  {distance !== undefined ? (distance < 15 ? ' · you are at the point' : ` · ${shortDistance(distance)} away`) : ''}
                </Txt>
              </View>
              {meeting ? (
                <Button label="Go" variant="secondary" size="sm" icon="navigation" fullWidth={false} onPress={() => void Linking.openURL(mapsUrl(meeting.lat, meeting.lng, meeting.label.en))} />
              ) : null}
            </View>
          </View>
          <VenueMap zones={venue?.zones ?? []} focus={focus} meeting={meeting} height={165} zoneId={mission.child.zoneId} />
        </Card>

        {/* Checklist */}
        <Card>
          <SectionTitle title="Before the handover" />
          {CHECKLIST.map((item, i) => (
            <View key={item}>
              <PressableScale
                onPress={() => setChecked((list) => list.map((c, j) => (j === i ? !c : c)))}
                scaleTo={0.99}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 11 }}
              >
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 8,
                    borderWidth: 1.6,
                    borderColor: checked[i] ? colors.mint : colors.lineStrong,
                    backgroundColor: checked[i] ? colors.mint : colors.card,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {checked[i] ? <Icon name="check" size={13} color={colors.white} strokeWidth={3} /> : null}
                </View>
                <Txt variant="small" color={checked[i] ? colors.ink : colors.inkMuted} style={{ flex: 1, lineHeight: 20 }}>{item}</Txt>
              </PressableScale>
              {i < CHECKLIST.length - 1 ? <Divider /> : null}
            </View>
          ))}
        </Card>

        <Card style={{ gap: 12 }}>
          <Field
            label="Handover note"
            value={note}
            onChangeText={setNote}
            placeholder="Who received the child? Anything the coordinator should know"
            multiline
            maxLength={500}
          />
          {stepIndex === 1 ? (
            <Button label="I'm at the reunification point" size="lg" icon="mapPin" loading={busy} onPress={() => void arrive()} />
          ) : (
            <Button
              label="Confirm handover"
              variant="success"
              size="lg"
              icon="handshake"
              loading={busy}
              disabled={!allChecked}
              onPress={() => void handover()}
            />
          )}
          {stepIndex === 2 && !allChecked ? (
            <Txt variant="tiny" color={colors.muted} align="center">
              Tick the three checks above to confirm the handover.
            </Txt>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
            <Icon name="lock" size={11} color={colors.mutedLight} />
            <Txt variant="tiny" color={colors.mutedLight} align="center">
              Never hand the child to an adult the coordinator has not verified.
            </Txt>
          </View>
        </Card>
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
