import { View } from 'react-native';
import { colors, fonts } from '../theme';
import { Txt } from './Text';

const PALETTES = [
  { bg: '#E7F2EA', fg: '#1F6B4A' },
  { bg: '#FDEEE6', fg: '#B44A24' },
  { bg: '#E9EDFB', fg: '#3552A6' },
  { bg: '#F4ECFB', fg: '#6C3FA5' },
  { bg: '#FBF1DC', fg: '#8D6411' },
  { bg: '#E6F3F5', fg: '#216A75' },
];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, size = 44, ring = false }: { name: string; size?: number; ring?: boolean }) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  const palette = PALETTES[hash % PALETTES.length];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: palette.bg,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: ring ? 2.5 : 0,
        borderColor: colors.card,
      }}
    >
      <Txt style={{ fontFamily: fonts.bodyBold, fontSize: size * 0.34, color: palette.fg, letterSpacing: 0.3 }}>{initials(name)}</Txt>
    </View>
  );
}
