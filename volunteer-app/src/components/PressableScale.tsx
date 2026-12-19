import { useRef } from 'react';
import { Animated, Pressable, Platform } from 'react-native';
import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { tap } from '../feedback';

/**
 * A Pressable that scales down slightly while held (and fades), the cheapest way to make every
 * touch feel physical. Uses the native driver for transform/opacity where available.
 */
export function PressableScale({
  children,
  onPress,
  disabled,
  style,
  scaleTo = 0.97,
  haptic = 'light',
  accessibilityLabel,
  accessibilityRole = 'button',
}: {
  children: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  haptic?: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'none';
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link' | 'none';
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const animate = (toScale: number, toOpacity: number) => {
    Animated.parallel([
      Animated.spring(scale, { toValue: toScale, useNativeDriver: Platform.OS !== 'web', speed: 40, bounciness: 4 }),
      Animated.timing(opacity, { toValue: toOpacity, duration: 120, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();
  };
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPressIn={() => !disabled && animate(scaleTo, 0.9)}
      onPressOut={() => animate(1, 1)}
      onPress={() => {
        if (disabled) return;
        if (haptic !== 'none') void tap(haptic);
        onPress?.();
      }}
    >
      <Animated.View style={[style, { transform: [{ scale }], opacity: disabled ? 0.45 : opacity }]}>{children}</Animated.View>
    </Pressable>
  );
}
