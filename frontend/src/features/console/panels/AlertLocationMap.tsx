import { Circle, CircleMarker, MapContainer, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { AlertLocation } from '../../../lib/types';

/** Zoom that fits the error circle: about 2 x radius across a 240 px wide map at the latitude of the venue. */
function zoomFor(radiusMeters: number): number {
  const metresPerPixelNeeded = (radiusMeters * 3) / 240;
  const z = Math.log2((156543.03 * Math.cos((26.9 * Math.PI) / 180)) / Math.max(metresPerPixelNeeded, 0.05));
  return Math.max(15, Math.min(20, Math.floor(z)));
}

/** Small map for one Match Alert: pin plus a translucent error-radius circle, labelled as an estimate. */
export function AlertLocationMap({ location, reason }: { location?: AlertLocation | null; reason?: string }) {
  if (!location) {
    return <p className="text-sm text-slate-500">Estimated location unavailable{reason ? `: ${reason}` : ''}.</p>;
  }
  const radius = Math.round(location.errorRadiusMeters);
  const center: [number, number] = [location.lat, location.lng];
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">
        Estimated location (±{radius} m)
        <span className="ml-2 text-xs font-normal text-slate-500">
          from {location.droneId} at {Math.round(location.droneAltitudeMeters)} m, flat-ground estimate
        </span>
      </p>
      <MapContainer center={center} zoom={zoomFor(location.errorRadiusMeters)} scrollWheelZoom={false} className="h-48 w-full rounded border border-slate-300">
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
        <Circle center={center} radius={location.errorRadiusMeters} pathOptions={{ color: '#dc2626', fillColor: '#ef4444', fillOpacity: 0.2, weight: 1 }} />
        <CircleMarker center={center} radius={7} pathOptions={{ color: '#7f1d1d', fillColor: '#dc2626', fillOpacity: 0.95 }} />
      </MapContainer>
    </div>
  );
}
