import Svg, { Circle } from 'react-native-svg';
import { View } from 'react-native';
import { colors, fonts } from '../theme';
import { Txt } from './Text';

/** Match-score ring: number in the middle, one arc whose sweep is the score. */
export function ScoreRing({ score, size = 92, stroke = 8, label = 'match' }: { score: number; size?: number; stroke?: number; label?: string }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const color = clamped >= 70 ? colors.mint : clamped >= 50 ? colors.amber : colors.muted;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.paperDim} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - clamped / 100)}
          strokeLinecap="round"
        />
      </Svg>
      <Txt style={{ fontFamily: fonts.displayBold, fontSize: size * 0.28, color: colors.ink, letterSpacing: -1 }}>{Math.round(clamped)}</Txt>
      <Txt style={{ fontFamily: fonts.bodyBold, fontSize: 9, color: colors.muted, letterSpacing: 1, textTransform: 'uppercase' }}>{label}</Txt>
    </View>
  );
}
