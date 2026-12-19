import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from '../theme';

/**
 * Hand-drawn line icons (24x24 grid, round caps). Keeping them in the app avoids an icon-font
 * dependency and keeps every glyph on the same stroke weight.
 */
const ICONS = {
  shield: ['M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z'],
  check: ['M5 12.5l4.5 4.5L19 6.5'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  chevronLeft: ['M15 5l-7 7 7 7'],
  chevronRight: ['M9 5l7 7-7 7'],
  chevronDown: ['M5 9l7 7 7-7'],
  home: ['M4 11l8-7 8 7v8a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1v-8z'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  user: ['M12 12a4 4 0 100-8 4 4 0 000 8z', 'M4 21c0-4 3.6-6 8-6s8 2 8 6'],
  users: ['M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7z', 'M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5', 'M16 4.5a3.5 3.5 0 010 6.8', 'M17.5 14.6c2.4.6 4 2.4 4 5.4'],
  mapPin: ['M12 21s-7-6.1-7-11a7 7 0 1114 0c0 4.9-7 11-7 11z', 'M12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z'],
  navigation: ['M12 2.5l8.5 19-8.5-5.5-8.5 5.5 8.5-19z'],
  phone: ['M5 3.5h4l2 5-2.5 1.5a12 12 0 005.5 5.5L15.5 13l5 2v4a2 2 0 01-2.2 2A17.5 17.5 0 013 5.7 2 2 0 015 3.5z'],
  bell: ['M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8', 'M10.3 21a2 2 0 003.4 0'],
  clock: ['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 7v5l3.5 2'],
  search: ['M11 19a8 8 0 100-16 8 8 0 000 16z', 'M21 21l-4.3-4.3'],
  alert: ['M12 3.5l9 16H3l9-16z', 'M12 10v4.5', 'M12 17.5h.01'],
  heart: ['M12 20.5S3.5 15 3.5 8.8A4.8 4.8 0 0112 5.4a4.8 4.8 0 018.5 3.4C20.5 15 12 20.5 12 20.5z'],
  arrowRight: ['M4 12h15', 'M13 6l6 6-6 6'],
  arrowUpRight: ['M7 17L17 7', 'M8 7h9v9'],
  refresh: ['M20 11a8 8 0 10-2.3 6.3', 'M20 4v7h-7'],
  logout: ['M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3', 'M10 8l-4 4 4 4', 'M6 12h11'],
  server: ['M4 4h16v6H4z', 'M4 14h16v6H4z', 'M7.5 7h.01', 'M7.5 17h.01'],
  wifiOff: ['M2 2l20 20', 'M8.5 15.5a5 5 0 017 0', 'M5 12a10 10 0 013-2', 'M16 10a10 10 0 013 2', 'M12 19h.01'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V7.5a3.5 3.5 0 017 0V11'],
  radio: ['M12 14a2 2 0 100-4 2 2 0 000 4z', 'M7.8 7.8a6 6 0 000 8.4', 'M16.2 16.2a6 6 0 000-8.4', 'M4.9 4.9a10 10 0 000 14.2', 'M19.1 19.1a10 10 0 000-14.2'],
  route: ['M6 19a2.5 2.5 0 100-5 2.5 2.5 0 000 5z', 'M18 10a2.5 2.5 0 100-5 2.5 2.5 0 000 5z', 'M8.5 16.5h4a4 4 0 004-4v0a4 4 0 00-4-4h-4'],
  camera: ['M4 8h3l2-2.5h6L17 8h3v12H4z', 'M12 17a4 4 0 100-8 4 4 0 000 8z'],
  info: ['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 11v6', 'M12 7.5h.01'],
  sparkle: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z'],
  plus: ['M12 5v14', 'M5 12h14'],
  send: ['M21 3L10.5 13.5', 'M21 3l-7 18-3.5-7.5L3 10l18-7z'],
  flag: ['M5 21V4', 'M5 4h11l-2 4 2 4H5'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 15a3 3 0 100-6 3 3 0 000 6z'],
  handshake: ['M8 12l3 3 2-2', 'M2.5 10.5l4-4 4 2 3-1 6 5-4 4-3-1-3 3-7-7z'],
  badge: ['M12 3l2.2 2.2 3.1-.4.6 3.1L20.7 9l-1.6 2.7 1.6 2.7-2.8 1.1-.6 3.1-3.1-.4L12 20.4l-2.2-2.2-3.1.4-.6-3.1L3.3 14.4 4.9 11.7 3.3 9l2.8-1.1.6-3.1 3.1.4L12 3z', 'M9 11.5l2 2 4-4'],
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 22,
  color = colors.ink,
  strokeWidth = 1.9,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {ICONS[name].map((d, i) => (
        <Path key={i} d={d} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

/** The app mark: a filled shield with a child-safe heart cut in the middle. */
export function LogoMark({ size = 44, color = colors.ink, accent = colors.accent }: { size?: number; color?: string; accent?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Path d="M24 4l16 6.5V24c0 9.6-6.7 17.2-16 20-9.3-2.8-16-10.4-16-20V10.5L24 4z" fill={color} />
      <Path d="M24 34s-8-5-8-10.6A4.4 4.4 0 0124 20a4.4 4.4 0 018 3.4C32 29 24 34 24 34z" fill={accent} />
      <Circle cx="24" cy="14.5" r="2" fill={accent} opacity={0.9} />
    </Svg>
  );
}
