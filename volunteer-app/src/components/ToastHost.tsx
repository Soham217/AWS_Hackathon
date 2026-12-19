import { useEffect, useRef } from 'react';
import { Animated, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/AppContext';
import { colors, fonts, radii, shadow } from '../theme';
import { Icon } from './Icon';
import { Txt } from './Text';
import { PressableScale } from './PressableScale';

/** Floating confirmation / error pill. The provider owns the message and its lifetime. */
export function ToastHost() {
  const { toast, dismissToast } = useApp();
  const insets = useSafeAreaInsets();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(progress, {
      toValue: toast ? 1 : 0,
      useNativeDriver: Platform.OS !== 'web',
      speed: 24,
      bounciness: 5,
    }).start();
  }, [toast, progress]);

  if (!toast && (progress as unknown as { _value: number })._value === 0) return null;

  const tone = toast?.tone === 'error' ? colors.danger : toast?.tone === 'success' ? colors.mint : colors.accent;
  const icon = toast?.tone === 'error' ? 'alert' : toast?.tone === 'success' ? 'check' : 'info';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: insets.top + 10,
        left: 16,
        right: 16,
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-16, 0] }) }],
      }}
    >
      <PressableScale onPress={dismissToast} haptic="none" scaleTo={0.99}>
        <View
          style={[
            {
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              backgroundColor: colors.ink,
              borderRadius: radii.lg,
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderWidth: 1,
              borderColor: colors.inkSoft,
            },
            shadow.lifted,
          ]}
        >
          <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: tone, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={13} color={colors.white} strokeWidth={2.6} />
          </View>
          <Txt style={{ flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.white, lineHeight: 18 }} numberOfLines={3}>
            {toast?.message ?? ''}
          </Txt>
          <Icon name="x" size={14} color="rgba(255,255,255,0.45)" />
        </View>
      </PressableScale>
    </Animated.View>
  );
}
