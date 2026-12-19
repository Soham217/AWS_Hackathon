import { useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { Button, IconButton } from '../components/Button';
import { Field } from '../components/Field';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Card, Divider } from '../components/Layout';
import { PressableScale } from '../components/PressableScale';
import { Txt } from '../components/Text';
import { useApp } from '../state/AppContext';
import { colors, fonts, layout, radii } from '../theme';
import type { VolunteerAvailability } from '../types';
import { TAB_BAR_SPACE } from './TabShell';

const ROLE_LABEL = { volunteer: 'General responder', security: 'Security', medic: 'Medic' } as const;
const AVAILABILITY: { value: VolunteerAvailability; label: string; hint: string }[] = [
  { value: 'available', label: 'On duty', hint: 'You are shown as ready on the response board.' },
  { value: 'busy', label: 'Busy', hint: 'You are marked busy while you handle a mission.' },
  { value: 'off', label: 'Off duty', hint: 'You leave the on-duty count until you switch back.' },
];

function Row({ icon, title, subtitle, onPress, right, danger }: { icon: IconName; title: string; subtitle?: string; onPress?: () => void; right?: React.ReactNode; danger?: boolean }) {
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: danger ? colors.dangerSoft : colors.paperDim, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color={danger ? colors.danger : colors.inkMuted} strokeWidth={1.9} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Txt variant="title" color={danger ? colors.danger : colors.ink}>{title}</Txt>
        {subtitle ? <Txt variant="tiny" color={colors.muted}>{subtitle}</Txt> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevronRight" size={16} color={colors.mutedLight} /> : null)}
    </View>
  );
  if (!onPress) return content;
  return <PressableScale onPress={onPress} scaleTo={0.99}>{content}</PressableScale>;
}

export function ProfileScreen() {
  const { session, apiUrl, setApiUrl, setAvailability, signOut, history, loadHistory } = useApp();
  const insets = useSafeAreaInsets();
  if (!session) return null;
  const me = session.volunteer;
  const [serverOpen, setServerOpen] = useState(false);
  const [serverDraft, setServerDraft] = useState(apiUrl);
  const [confirmingOut, setConfirmingOut] = useState(false);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const responded = history.filter((m) => m.status === 'reunited').length;

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: TAB_BAR_SPACE + 18, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }} showsVerticalScrollIndicator={false}>
        <Txt variant="h1">Profile</Txt>
        <Txt variant="small" color={colors.muted} style={{ marginTop: 3 }}>Your responder identity and preferences.</Txt>

        <Card style={{ marginTop: 18, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Avatar name={me.name} size={54} />
            <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
              <Txt variant="h2" numberOfLines={1}>{me.name}</Txt>
              <Txt variant="small" color={colors.muted} numberOfLines={1}>{ROLE_LABEL[me.role]}</Txt>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
                <Icon name="phone" size={11} color={colors.mutedLight} />
                <Txt variant="tiny" color={colors.muted} numberOfLines={1}>{me.phone}</Txt>
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <View style={{ backgroundColor: colors.mintSoft, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill }}>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10, color: colors.mint, letterSpacing: 0.3 }}>ID {me.volunteerId.slice(0, 5).toUpperCase()}</Txt>
            </View>
            <View style={{ backgroundColor: colors.paperDim, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill }}>
              <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 10, color: colors.muted }}>SINCE {new Date(me.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }).toUpperCase()}</Txt>
            </View>
          </View>
          <Divider />
          <View style={{ flexDirection: 'row', gap: 20 }}>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontFamily: fonts.displayBold, fontSize: 20 }}>{responded}</Txt>
              <Txt variant="tiny" color={colors.muted}>Children reunited</Txt>
            </View>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontFamily: fonts.displayBold, fontSize: 20 }}>{history.length}</Txt>
              <Txt variant="tiny" color={colors.muted}>Missions completed</Txt>
            </View>
          </View>
        </Card>

        <Txt variant="label" color={colors.muted} style={{ marginTop: 24, marginBottom: 10 }}>Availability</Txt>
        <Card padded={false} style={{ paddingHorizontal: 16 }}>
          {AVAILABILITY.map((option, i) => {
            const selected = option.value === me.availability;
            return (
              <View key={option.value}>
                <PressableScale onPress={() => void setAvailability(option.value)} scaleTo={0.99} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 }}>
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      borderWidth: 2,
                      borderColor: selected ? colors.mint : colors.lineStrong,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.card,
                    }}
                  >
                    {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.mint }} /> : null}
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Txt variant="title">{option.label}</Txt>
                    <Txt variant="tiny" color={colors.muted}>{option.hint}</Txt>
                  </View>
                  {selected ? (
                    <View style={{ backgroundColor: colors.mintSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill }}>
                      <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 9.5, color: colors.mint, letterSpacing: 0.4 }}>CURRENT</Txt>
                    </View>
                  ) : null}
                </PressableScale>
                {i < AVAILABILITY.length - 1 ? <Divider /> : null}
              </View>
            );
          })}
        </Card>

        <Txt variant="label" color={colors.muted} style={{ marginTop: 24, marginBottom: 10 }}>Preferences</Txt>
        <Card padded={false} style={{ paddingHorizontal: 16 }}>
          <Row
            icon="server"
            title="Server"
            subtitle={apiUrl.replace(/^https?:\/\//, '')}
            onPress={() => { setServerOpen((o) => !o); setServerDraft(apiUrl); }}
          />
          {serverOpen ? (
            <View style={{ paddingBottom: 16, gap: 10 }}>
              <Field label="API server URL" value={serverDraft} onChangeText={setServerDraft} icon="server" placeholder="http://192.168.1.20:3001" keyboardType="url" hint="Saving a different server signs you out." />
              <Button
                label="Save server"
                size="sm"
                onPress={() => { void setApiUrl(serverDraft).then(() => setServerOpen(false)); }}
                disabled={!serverDraft.trim()}
              />
            </View>
          ) : null}
          <Divider />
          <Row
            icon="bell"
            title="Mission notifications"
            subtitle="Banner while the app is open · opens device settings"
            onPress={() => { if (Platform.OS !== 'web') void Linking.openSettings(); }}
            right={<View style={{ backgroundColor: colors.mintSoft, paddingHorizontal: 9, paddingVertical: 3, borderRadius: radii.pill }}><Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10.5, color: colors.mint }}>ON</Txt></View>}
          />
          <Divider />
          <Row icon="shield" title="Privacy" subtitle="Location only while on a mission · child data deleted after handover" />
        </Card>

        <Txt variant="label" color={colors.muted} style={{ marginTop: 24, marginBottom: 10 }}>Session</Txt>
        <Card padded={false} style={{ paddingHorizontal: 16 }}>
          {confirmingOut ? (
            <View style={{ paddingVertical: 14, gap: 10 }}>
              <Txt variant="small" color={colors.muted}>Sign out of this responder session?</Txt>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Cancel" variant="secondary" size="sm" fullWidth={false} onPress={() => setConfirmingOut(false)} style={{ flex: 1 }} />
                <Button label="Sign out" variant="danger" size="sm" fullWidth={false} onPress={() => void signOut()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <Row icon="logout" title="Sign out" subtitle="Leave the response team on this device" danger onPress={() => setConfirmingOut(true)} />
          )}
        </Card>

        <View style={{ alignItems: 'center', marginTop: 26, gap: 4 }}>
          <Icon name="shield" size={16} color={colors.mutedLight} />
          <Txt variant="tiny" color={colors.mutedLight}>SafeHaven Responder · hackathon build</Txt>
          <Txt variant="tiny" color={colors.mutedLight}>Every child data record ends with the handover.</Txt>
        </View>
      </ScrollView>
    </View>
  );
}
