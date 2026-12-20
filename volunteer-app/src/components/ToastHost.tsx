import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/AppContext';
import type { Toast } from '../state/AppContext';
import { colors, fonts, radii, shadow } from '../theme';
import { Icon } from './Icon';
import { Txt } from './Text';
import { PressableScale } from './PressableScale';

/** Floating confirmation / error pill. The provider owns the message and its lifetime. */
export function ToastHost() {
  const { toast, dismissToast } = useApp();
  const insets = useSafeAreaInsets();
  const progress = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState<Toast | null>(toast);

  useEffect(() => {
    if (toast) {
      setShown(toast);
      Animated.spring(progress, {
        toValue: 1,
        useNativeDriver: Platform.OS !== 'web',
        speed: 24,
        bounciness: 5,
      }).start();
      return;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      if (finished) setShown(null);
    });
  }, [toast, progress]);

  if (!shown) return null;

  const tone = shown.tone === 'error' ? colors.danger : shown.tone === 'success' ? colors.mint : colors.accent;
  const icon = shown.tone === 'error' ? 'alert' : shown.tone === 'success' ? 'check' : 'info';

  return (
    <Animated.View
      pointerEvents={toast ? 'box-none' : 'none'}
      style={{
        position: 'absolute',
        top: insets.top + 64,
        left: 16,
        right: 16,
        alignItems: 'center',
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) }],
      }}
    >
      <PressableScale onPress={dismissToast} haptic="none" scaleTo={0.99} style={{ width: '100%', maxWidth: 608 }}>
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
            {shown.message}
          </Txt>
          <Icon name="x" size={14} color="rgba(255,255,255,0.45)" />
        </View>
      </PressableScale>
    </Animated.View>
  );
}
