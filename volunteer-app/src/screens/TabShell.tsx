import { useEffect, useRef } from 'react';
import { Animated, Platform, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, layout, radii, shadow } from '../theme';
import { useRouter } from '../navigation/routerContext';
import type { TabName } from '../navigation/routerContext';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { PressableScale } from '../components/PressableScale';
import { Txt } from '../components/Text';
import { HomeScreen } from './HomeScreen';
import { MissionsScreen } from './MissionsScreen';
import { ProfileScreen } from './ProfileScreen';

export const TAB_BAR_SPACE = 104;

const TABS: { name: TabName; label: string; icon: IconName }[] = [
  { name: 'respond', label: 'Respond', icon: 'radio' },
  { name: 'missions', label: 'Missions', icon: 'list' },
  { name: 'profile', label: 'Profile', icon: 'user' },
];

function TabFade({ children }: { children: React.ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translate = useRef(new Animated.Value(8)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(translate, { toValue: 0, duration: 220, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();
  }, [opacity, translate]);
  return <Animated.View style={{ flex: 1, opacity, transform: [{ translateY: translate }] }}>{children}</Animated.View>;
}

function TabBar() {
  const { tab, setTab } = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // On a narrow phone only the active tab keeps its label, so the three items never crowd.
  const compact = width < 380;
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: Math.max(insets.bottom, 10) }}>
      <View style={{ width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: 16 }}>
        <View
          style={[
            {
              flexDirection: 'row',
              backgroundColor: colors.card,
              borderRadius: radii.xxl,
              borderWidth: 1,
              borderColor: colors.line,
              padding: 6,
              gap: 4,
            },
            shadow.lifted,
          ]}
        >
          {TABS.map((item) => {
            const active = item.name === tab;
            return (
              <PressableScale
                key={item.name}
                onPress={() => setTab(item.name)}
                scaleTo={0.97}
                accessibilityLabel={item.label}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                  paddingVertical: 11,
                  borderRadius: radii.lg,
                  backgroundColor: active ? colors.ink : 'transparent',
                }}
              >
                <Icon name={item.icon} size={19} color={active ? colors.white : colors.muted} strokeWidth={active ? 2.2 : 1.9} />
                {!compact || active ? (
                  <Txt style={{ fontFamily: active ? fonts.bodySemi : fonts.bodyMedium, fontSize: 12.5, color: active ? colors.white : colors.muted }}>
                    {item.label}
                  </Txt>
                ) : null}
              </PressableScale>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function TabShell() {
  const { tab } = useRouter();
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <TabFade key={tab}>
        {tab === 'respond' ? <HomeScreen /> : tab === 'missions' ? <MissionsScreen /> : <ProfileScreen />}
      </TabFade>
      <TabBar />
    </View>
  );
}
