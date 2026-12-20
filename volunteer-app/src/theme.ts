/** SafeHaven Responder design tokens: one warm field palette, two typefaces, one spacing scale. */

export const colors = {
  ink: '#0C1A14',
  inkSoft: '#16281F',
  inkMuted: '#3C4B43',
  paper: '#F6F5F0',
  paperDim: '#EFEEE7',
  card: '#FFFFFF',
  line: '#E6E3D8',
  lineStrong: '#D6D2C3',
  muted: '#6E766F',
  mutedLight: '#9AA19A',
  accent: '#FF6B3D',
  accentPressed: '#E85A2E',
  accentSoft: '#FFEDE5',
  mint: '#0FA97E',
  mintSoft: '#E2F7EF',
  amber: '#D98A0B',
  amberSoft: '#FDF2D9',
  danger: '#D64242',
  dangerSoft: '#FBE8E8',
  blue: '#3570E0',
  blueSoft: '#E8EFFD',
  purple: '#7A5AF8',
  purpleSoft: '#EFEBFE',
  white: '#FFFFFF',
  overlay: 'rgba(9, 20, 15, 0.55)',
  shadow: 'rgba(12, 26, 20, 0.10)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
  giant: 56,
} as const;

export const radii = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  xxl: 28,
  pill: 999,
} as const;

/** Web/tablet keeps the phone-like column readable instead of stretching cards edge to edge. */
export const layout = {
  contentMaxWidth: 640,
} as const;

export const fonts = {
  body: 'Manrope_400Regular',
  bodyMedium: 'Manrope_500Medium',
  bodySemi: 'Manrope_600SemiBold',
  bodyBold: 'Manrope_700Bold',
  display: 'SpaceGrotesk_600SemiBold',
  displayBold: 'SpaceGrotesk_700Bold',
  displayMedium: 'SpaceGrotesk_500Medium',
} as const;

export const shadow = {
  card: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },
  lifted: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.12,
    shadowRadius: 28,
    elevation: 8,
  },
  subtle: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
} as const;
