import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { Button, IconButton } from '../components/Button';
import { Field, Segmented } from '../components/Field';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Card, Divider } from '../components/Layout';
import { PressableScale } from '../components/PressableScale';
import { Txt } from '../components/Text';
import { useApp } from '../state/AppContext';
import { colors, fonts, radii } from '../theme';
import type { VolunteerAvailability } from '../types';
import { TAB_BAR_SPACE } from './TabShell';

const ROLE_LABEL = { volunteer: 'General responder', security: 'Security', medic: 'Medic' } as const;
const AVAILABILITY: { value: VolunteerAvailability; label: string; hint: string }[] = [
  { value: 'available', label: 'On duty', hint: 'You receive every new match.' },
  { value: 'busy', label: 'Busy', hint: 'Finish your current mission first.' },
  { value: 'off', label: 'Off duty', hint: 'No dispatch until you switch back.' },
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
  const { session, apiUrl, setApiUrl, setAvailability, signOut, history } = useApp();
  const insets = useSafeAreaInsets();
  const me = session!.volunteer;
  const [serverOpen, setServerOpen] = useState(false);
  const [serverDraft, setServerDraft] = useState(apiUrl);
  const [confirmingOut, setConfirmingOut] = useState(false);

  const availability = AVAILABILITY.find((a) => a.value === me.availability) ?? AVAILABILITY[0];
  const responded = history.filter((m) => m.status === 'reunited').length;

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: TAB_BAR_SPACE + 18 }} showsVerticalScrollIndicator={false}>
        <Txt variant="h1">Profile</Txt>
        <Txt variant="small" color={colors.muted} style={{ marginTop: 3 }}>Your responder identity and preferences.</Txt>

        <Card style={{ marginTop: 18, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Avatar name={me.name} size={58} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="h2">{me.name}</Txt>
              <Txt variant="small" color={colors.muted}>{ROLE_LABEL[me.role]} · {me.phone}</Txt>
            </View>
            <View style={{ backgroundColor: colors.mintSoft, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill }}>
              <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10.5, color: colors.mint }}>ID {me.volunteerId.slice(0, 5).toUpperCase()}</Txt>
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
        <Card style={{ gap: 10 }}>
          <Segmented options={AVAILABILITY.map((a) => ({ value: a.value, label: a.label }))} value={me.availability} onChange={(v) => void setAvailability(v)} />
          <Txt variant="small" color={colors.muted}>{availability.hint}</Txt>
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
              <Field label="API server URL" value={serverDraft} onChangeText={setServerDraft} icon="server" placeholder="http://192.168.1.20:3001" keyboardType="url" />
              <Button
                label="Save server"
                size="sm"
                onPress={() => { void setApiUrl(serverDraft).then(() => setServerOpen(false)); }}
                disabled={!serverDraft.trim()}
              />
            </View>
          ) : null}
          <Divider />
          <Row icon="bell" title="Mission notifications" subtitle="Local alert when a new match arrives" right={<View style={{ backgroundColor: colors.mintSoft, paddingHorizontal: 9, paddingVertical: 3, borderRadius: radii.pill }}><Txt style={{ fontFamily: fonts.bodyBold, fontSize: 10.5, color: colors.mint }}>ON</Txt></View>} />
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
