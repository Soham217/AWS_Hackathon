import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Chip, Field } from '../components/Field';
import { ErrorBanner, EmptyState } from '../components/Feedback';
import { Icon } from '../components/Icon';
import { Card, Header } from '../components/Layout';
import { Txt } from '../components/Text';
import { useRouter } from '../navigation/routerContext';
import type { Route } from '../navigation/routerContext';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii } from '../theme';
import { childHeadline } from '../utils/format';

const CONDITIONS = ['Safe and well', 'Scared but safe', 'Needs first aid', 'Injured'] as const;

export function FoundScreen({ route }: { route: Extract<Route, { name: 'found' }> }) {
  const { back, replace } = useRouter();
  const { missionById, advance, showToast } = useApp();
  const insets = useSafeAreaInsets();
  const id = route.id;
  const mission = missionById(id);
  const [condition, setCondition] = useState<string>(CONDITIONS[0]);
  const [note, setNote] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(mission?.location ? { lat: mission.location.lat, lng: mission.location.lng } : mission?.child.lastSeen ?? null);
  const [coordsSource, setCoordsSource] = useState<'estimate' | 'gps'>('estimate');
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!mission) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top + 10, paddingHorizontal: 20 }}>
        <StatusBar style="dark" />
        <Header onBack={back} title="Report found" />
        <Card style={{ marginTop: 24 }}>
          <EmptyState icon="search" title="This mission is no longer available" body="The coordinator may have cancelled it, or another responder finished it." actionLabel="Go back" onAction={back} />
        </Card>
      </View>
    );
  }

  const shareLocation = async () => {
    setLocating(true);
    setError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setError('Location permission was not granted. The coordinator still gets your note.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
      setCoordsSource('gps');
    } catch {
      setError('Could not read your location. You can still notify without it.');
    } finally {
      setLocating(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    const text = note.trim() ? `${condition}. ${note.trim()}` : condition;
    try {
      await advance(id, 'child_found', { note: text, ...(coords ? { location: coords } : {}) });
      showToast('Coordinator notified. Bring the child to the reunification point.', 'success');
      replace({ name: 'reunite', id });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not notify the coordinator');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style="dark" />
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}>
        <Header onBack={back} title="Report found" subtitle="This goes straight to the coordinator" />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 14, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', paddingVertical: 10 }}>
          <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={27} color={colors.white} strokeWidth={2.8} />
            </View>
          </View>
          <Txt variant="h1" align="center" style={{ marginTop: 14 }}>You found them.</Txt>
          <Txt variant="small" color={colors.muted} align="center" style={{ marginTop: 4, maxWidth: 280 }}>
            Stay with the child. Send what you see, then walk together to the reunification point.
          </Txt>
        </View>

        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="heart" size={18} color={colors.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt variant="title" numberOfLines={1}>{childHeadline(mission.child.portfolio)}</Txt>
            <Txt variant="tiny" color={colors.muted}>{mission.child.zoneLabel ?? 'Venue'}</Txt>
          </View>
        </Card>

        <Card style={{ gap: 14 }}>
          {error ? <ErrorBanner message={error} /> : null}
          <View style={{ gap: 8 }}>
            <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.inkMuted }}>How is the child?</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {CONDITIONS.map((c) => (
                <Chip key={c} label={c} selected={condition === c} onPress={() => setCondition(c)} tone={c === 'Injured' || c === 'Needs first aid' ? 'danger' : 'mint'} />
              ))}
            </View>
          </View>
          <Field
            label="What do you see?"
            value={note}
            onChangeText={setNote}
            placeholder="Landmark, stall name, gate… anything that helps the coordinator reach you"
            multiline
            maxLength={500}
          />
          <View style={{ gap: 8 }}>
            <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.inkMuted }}>Location attached</Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.paper, borderRadius: radii.lg, padding: 12 }}>
              <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: coords ? colors.mintSoft : colors.paperDim, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="mapPin" size={16} color={coords ? colors.mint : colors.muted} strokeWidth={2} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="small" style={{ fontFamily: fonts.bodySemi }}>{coords ? (coordsSource === 'gps' ? 'GPS position ready' : 'Drone estimate attached') : 'No position yet'}</Txt>
                <Txt variant="tiny" color={colors.muted}>{coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'The coordinator can still follow your note'}</Txt>
              </View>
              <Button label={coords ? 'Update' : 'Use GPS'} variant="secondary" size="sm" fullWidth={false} loading={locating} onPress={() => void shareLocation()} />
            </View>
          </View>
        </Card>

        <View style={{ backgroundColor: colors.ink, borderRadius: radii.xl, padding: 14, flexDirection: 'row', gap: 10 }}>
          <Icon name="info" size={17} color={colors.accent} strokeWidth={2} />
          <Txt variant="small" color="rgba(255,255,255,0.75)" style={{ flex: 1, lineHeight: 19 }}>
            Do not ask the child to walk alone. Keep them in sight and let a coordinator meet you at the reunification point.
          </Txt>
        </View>

        <Button label="Notify coordinator" variant="accent" size="lg" icon="send" loading={busy} onPress={() => void submit()} />
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
