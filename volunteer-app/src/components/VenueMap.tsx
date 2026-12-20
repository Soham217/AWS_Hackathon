import { useState } from 'react';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { View } from 'react-native';
import type { LatLng, Zone } from '../types';
import { colors, fonts, radii } from '../theme';
import { Txt } from './Text';

interface Box {
  south: number;
  west: number;
  north: number;
  east: number;
}

function bounds(zones: Zone[]): Box {
  if (!zones.length) return { south: 26.911, west: 75.7855, north: 26.9165, east: 75.791 };
  return {
    south: Math.min(...zones.map((z) => z.bounds.south)),
    west: Math.min(...zones.map((z) => z.bounds.west)),
    north: Math.max(...zones.map((z) => z.bounds.north)),
    east: Math.max(...zones.map((z) => z.bounds.east)),
  };
}

/**
 * A stylised venue map drawn from the real zone bounds (no tiles, no API key, works offline on the
 * drone companion and on web). Pins are the mission's estimated location and the reunification point.
 */
export function VenueMap({
  zones,
  focus,
  meeting,
  height = 190,
  showLegend = true,
  zoneId,
}: {
  zones: Zone[];
  focus?: LatLng | null;
  meeting?: LatLng | null;
  height?: number;
  showLegend?: boolean;
  zoneId?: string;
}) {
  const width = 340;
  const [measuredWidth, setMeasuredWidth] = useState(width);
  const pad = 26;
  const box = bounds(zones);
  const project = (p: LatLng) => ({
    x: pad + ((p.lng - box.west) / (box.east - box.west)) * (measuredWidth - pad * 2),
    y: pad + ((box.north - p.lat) / (box.north - box.south)) * (height - pad * 2),
  });
  const f = focus ? project(focus) : null;
  const m = meeting ? project(meeting) : null;
  // When the estimate and the meeting point coincide (a demo mission at the gate), nudge the flag
  // so both markers stay readable.
  const mOffset = f && m && Math.hypot(f.x - m.x, f.y - m.y) < 16 ? { x: m.x + 13, y: m.y - 13 } : m;

  return (
    <View
      style={{ borderRadius: radii.xl, overflow: 'hidden', backgroundColor: '#EEF0E7' }}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== measuredWidth) setMeasuredWidth(w);
      }}
    >
      <Svg width="100%" height={height} viewBox={`0 0 ${measuredWidth} ${height}`}>
        {/* grid */}
        {Array.from({ length: 9 }, (_, i) => (
          <Line key={`v${i}`} x1={(measuredWidth / 8) * i} y1={0} x2={(measuredWidth / 8) * i} y2={height} stroke={colors.ink} strokeOpacity={0.04} strokeWidth={1} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <Line key={`h${i}`} x1={0} y1={(height / 5) * i} x2={measuredWidth} y2={(height / 5) * i} stroke={colors.ink} strokeOpacity={0.04} strokeWidth={1} />
        ))}

        {zones.map((z) => {
          const a = project({ lat: z.bounds.north, lng: z.bounds.west });
          const b = project({ lat: z.bounds.south, lng: z.bounds.east });
          const active = zoneId === z.id;
          return (
            <Rect
              key={z.id}
              x={a.x}
              y={a.y}
              width={Math.max(4, b.x - a.x)}
              height={Math.max(4, b.y - a.y)}
              rx={9}
              fill={active ? colors.accent : colors.ink}
              fillOpacity={active ? 0.1 : 0.045}
              stroke={active ? colors.accent : colors.ink}
              strokeOpacity={active ? 0.55 : 0.14}
              strokeWidth={active ? 1.6 : 1}
            />
          );
        })}

        {zones.map((z) => {
          const p = project(z.center);
          return (
            <SvgText
              key={`label-${z.id}`}
              x={p.x}
              y={p.y + 3}
              fill={zoneId === z.id ? colors.accent : colors.muted}
              fontSize={8.5}
              fontFamily={fonts.bodySemi}
              textAnchor="middle"
              opacity={0.95}
            >
              {z.label.en.toUpperCase()}
            </SvgText>
          );
        })}

        {f && m ? <Line x1={f.x} y1={f.y} x2={mOffset!.x} y2={mOffset!.y} stroke={colors.ink} strokeOpacity={0.35} strokeWidth={1.5} strokeDasharray="4 5" /> : null}

        {mOffset ? (
          <Path
            d={`M${mOffset.x} ${mOffset.y - 9} l7 5 -7 5 z`}
            fill={colors.mint}
            stroke={colors.white}
            strokeWidth={1.5}
          />
        ) : null}

        {f ? (
          <>
            <Circle cx={f.x} cy={f.y} r={17} fill={colors.accent} fillOpacity={0.14} />
            <Circle cx={f.x} cy={f.y} r={10} fill={colors.accent} fillOpacity={0.22} />
            <Circle cx={f.x} cy={f.y} r={5.5} fill={colors.accent} stroke={colors.white} strokeWidth={2} />
          </>
        ) : null}
      </Svg>
      {showLegend ? (
        <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 14, paddingBottom: 12, marginTop: -4 }}>
          {f ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
              <Txt variant="tiny" color={colors.muted}>Last estimate</Txt>
            </View>
          ) : null}
          {m ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 0, height: 0, borderTopWidth: 4, borderBottomWidth: 4, borderLeftWidth: 7, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: colors.mint }} />
              <Txt variant="tiny" color={colors.muted}>Reunification point</Txt>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
