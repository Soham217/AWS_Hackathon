import { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { colors } from '../theme';

/** Concentric listening rings for the standby card. Three staggered loops, no assets. */
export function Radar({ size = 132, color = colors.mint }: { size?: number; color?: string }) {
  const values = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const loops = values.map((value, i) => {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.delay(i * 900),
          Animated.timing(value, { toValue: 1, duration: 2700, useNativeDriver: true }),
          Animated.timing(value, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.delay((2 - i) * 900),
        ]),
      );
      return loop;
    });
    const start = setTimeout(() => loops.forEach((l) => l.start()), 50);
    timers.push(start);
    return () => {
      timers.forEach(clearTimeout);
      loops.forEach((l) => l.stop());
    };
  }, [values]);

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {values.map((value, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: 1.4,
            borderColor: color,
            opacity: value.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0, 0.35, 0] }),
            transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.32, 1] }) }],
          }}
        />
      ))}
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
      <View style={{ position: 'absolute', width: 30, height: 30, borderRadius: 15, backgroundColor: color, opacity: 0.14 }} />
    </View>
  );
}
