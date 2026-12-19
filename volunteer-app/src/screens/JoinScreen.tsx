import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Field, Segmented } from '../components/Field';
import { Icon, LogoMark } from '../components/Icon';
import { ErrorBanner } from '../components/Feedback';
import { Txt } from '../components/Text';
import { colors, fonts, layout, radii, shadow, spacing } from '../theme';
import { useApp } from '../state/AppContext';
import type { VolunteerRole } from '../types';

const ROLES: { value: VolunteerRole; label: string; icon: 'heart' | 'shield' | 'plus' }[] = [
  { value: 'volunteer', label: 'Helper', icon: 'heart' },
  { value: 'security', label: 'Security', icon: 'shield' },
  { value: 'medic', label: 'Medic', icon: 'plus' },
];

export function JoinScreen() {
  const { join, apiUrl, setApiUrl } = useApp();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<VolunteerRole>('volunteer');
  const [accessCode, setAccessCode] = useState(process.env.EXPO_PUBLIC_VOLUNTEER_ACCESS_CODE ?? '');
  const [serverOpen, setServerOpen] = useState(false);
  const [serverUrl, setServerUrl] = useState(apiUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string; code?: string }>({});

  const submit = async () => {
    const errors: typeof fieldErrors = {};
    if (name.trim().length < 2) errors.name = 'Enter the name the coordinator will see';
    if (phone.replace(/\D/g, '').length < 6) errors.phone = 'Enter a phone number the team can reach';
    if (!accessCode.trim()) errors.code = 'Enter the venue code from the coordinator';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    setLoading(true);
    setError(null);
    try {
      const clean = serverUrl.trim().replace(/\/+$/, '');
      if (clean && clean !== apiUrl) await setApiUrl(clean);
      await join({ name: name.trim(), phone: phone.trim(), role, accessCode: accessCode.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join the response team');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style="light" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 28 }} keyboardShouldPersistTaps="handled">
          <LinearGradient
            colors={['#0C1A14', '#143126', '#1B4A36']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ paddingTop: insets.top + 22, paddingHorizontal: spacing.xl, paddingBottom: 78, borderBottomLeftRadius: 36, borderBottomRightRadius: 36, overflow: 'hidden' }}
          >
            {/* decorative orbit lines */}
            <View style={{ position: 'absolute', right: -70, top: -40, width: 240, height: 240, borderRadius: 120, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' }} />
            <View style={{ position: 'absolute', right: -20, top: 10, width: 140, height: 140, borderRadius: 70, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' }} />
            <View style={{ position: 'absolute', right: 28, top: 58, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
            <View style={{ position: 'absolute', left: -40, bottom: -30, width: 160, height: 160, borderRadius: 80, backgroundColor: 'rgba(255,107,61,0.08)' }} />

            <View style={{ width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 30 }}>
                <LogoMark size={38} color={colors.white} accent={colors.accent} />
                <View>
                  <Txt style={{ fontFamily: fonts.display, fontSize: 17, color: colors.white, letterSpacing: -0.2 }}>SafeHaven</Txt>
                  <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 9.5, color: 'rgba(255,255,255,0.55)', letterSpacing: 2 }}>RESPONDER</Txt>
                </View>
              </View>
              <Txt variant="display" color={colors.white} style={{ fontSize: 38, lineHeight: 41, maxWidth: 310 }}>
                Respond when it matters.
              </Txt>
              <Txt variant="body" color="rgba(255,255,255,0.68)" style={{ marginTop: 12, maxWidth: 300, lineHeight: 22 }}>
                The ground team that brings missing children back to their families at the fair.
              </Txt>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
                <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 11.5, color: 'rgba(255,255,255,0.62)', letterSpacing: 0.4 }}>
                  On-site responders · Winter Fair
                </Txt>
              </View>
            </View>
          </LinearGradient>

          <View style={{ paddingHorizontal: spacing.xl, marginTop: -46, width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' }}>
            <View
              style={[
                {
                  backgroundColor: colors.card,
                  borderRadius: radii.xxl,
                  padding: spacing.xxl,
                  gap: 16,
                  borderWidth: 1,
                  borderColor: colors.line,
                },
                shadow.lifted,
              ]}
            >
              <View>
                <Txt variant="h2">Join the response team</Txt>
                <Txt variant="small" color={colors.muted} style={{ marginTop: 4 }}>
                  Ask the Central Coordinator for the venue code.
                </Txt>
              </View>

              {error ? <ErrorBanner message={error} /> : null}

              <Field
                label="Full name"
                value={name}
                onChangeText={(t) => { setName(t); setFieldErrors((e) => ({ ...e, name: undefined })); }}
                placeholder="Asha Rao"
                icon="user"
                autoCapitalize="words"
                autoComplete="name"
                error={fieldErrors.name}
                returnKeyType="next"
              />
              <Field
                label="Phone"
                value={phone}
                onChangeText={(t) => { setPhone(t); setFieldErrors((e) => ({ ...e, phone: undefined })); }}
                placeholder="+91 90000 00000"
                icon="phone"
                keyboardType="phone-pad"
                autoComplete="tel"
                error={fieldErrors.phone}
              />
              <View style={{ gap: 7 }}>
                <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.inkMuted, letterSpacing: 0.2 }}>I am responding as</Txt>
                <Segmented options={ROLES} value={role} onChange={setRole} />
              </View>
              <Field
                label="Venue code"
                value={accessCode}
                onChangeText={(t) => { setAccessCode(t); setFieldErrors((e) => ({ ...e, code: undefined })); }}
                placeholder="From the coordinator"
                icon="lock"
                secureTextEntry
                error={fieldErrors.code}
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
              />
              <Button label="Start responding" iconRight="arrowRight" size="lg" onPress={() => void submit()} loading={loading} disabled={loading} style={{ marginTop: 2 }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <Icon name="shield" size={12} color={colors.muted} />
                <Txt variant="tiny" color={colors.muted} style={{ textAlign: 'center' }}>
                  Location is shared only while you are on a mission.
                </Txt>
              </View>
            </View>

            <View style={{ marginTop: 18, alignItems: 'center', gap: 8 }}>
              <Txt
                variant="small"
                color={colors.muted}
                onPress={() => setServerOpen((open) => !open)}
                style={{ textDecorationLine: 'underline', textDecorationColor: colors.lineStrong }}
              >
                {apiUrl.replace(/^https?:\/\//, '')}
              </Txt>
              {serverOpen ? (
                <View style={{ width: '100%', marginTop: 4 }}>
                  <Field
                    label="Server URL"
                    value={serverUrl}
                    onChangeText={setServerUrl}
                    placeholder="http://192.168.1.20:3001"
                    icon="server"
                    hint="On a phone, use the laptop's Wi-Fi address (ipconfig), not localhost."
                    keyboardType="url"
                  />
                </View>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
