import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Circle, CircleMarker, MapContainer, Marker, Polygon, Polyline, Popup, TileLayer, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';

type DroneState = 'patrolling' | 'dispatched' | 'returning';
interface LatLng {
  lat: number;
  lng: number;
}
interface DroneStatus {
  droneId: string;
  state: DroneState;
  position: LatLng;
  altitudeMeters: number;
  headingDegrees: number;
  assignedCaseId: string | null;
  orbiting: boolean;
  homeZone: string;
}
interface DispatchInfo {
  caseId: string;
  point: LatLng;
  droneIds: string[];
}
interface Venue {
  name: string;
  bounds: { south: number; west: number; north: number; east: number };
  orbitRadiusMeters: number;
  zones: { id: string; label: string; polygon: LatLng[]; waypoints: LatLng[] }[];
}

const POLL_MS = 1000;
const STATE_COLOUR: Record<DroneState, string> = { patrolling: '#16a34a', dispatched: '#dc2626', returning: '#d97706' };
const STATE_TEXT: Record<DroneState, string> = {
  patrolling: 'Patrolling its zone',
  dispatched: 'Dispatched to a Case',
  returning: 'Returning to patrol',
};

/** The marker glides between the 1 Hz updates because Leaflet moves it with a CSS transform. */
const STYLE = `.drone-marker{transition:transform ${POLL_MS}ms linear}.drone-dot{width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 4px rgba(0,0,0,.6)}`;

function droneIcon(state: DroneState): L.DivIcon {
  return L.divIcon({
    className: 'drone-marker',
    html: `<div class="drone-dot" style="background:${STATE_COLOUR[state]}"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

/** Venue map: Patrol Zones, the live Drone position and state, and the Case last-seen points. */
export function FleetMapPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [venue, setVenue] = useState<Venue | null>(null);
  const [drones, setDrones] = useState<DroneStatus[]>([]);
  const [dispatches, setDispatches] = useState<DispatchInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  useEffect(() => {
    let stopped = false;
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await api.get<{ drones: DroneStatus[]; dispatches: DispatchInfo[] }>('/drones');
        if (stopped) return;
        setDrones(res.data.drones);
        setDispatches(res.data.dispatches);
        setError(null);
      } catch (err) {
        if (isUnauthorized(err)) onUnauthorizedRef.current();
        else if (!stopped) setError(errorMessage(err));
      } finally {
        busy = false;
      }
    };
    api
      .get<Venue>('/venue')
      .then((r) => !stopped && setVenue(r.data))
      .catch((err) => (isUnauthorized(err) ? onUnauthorizedRef.current() : setError(errorMessage(err))));
    const first = setTimeout(load, 0);
    const id = setInterval(load, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  return (
    <section className="space-y-3">
      <style>{STYLE}</style>

      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-800">Drone Fleet</h2>
        {drones.length > 0 && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            {drones.length} drone{drones.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {/* Drone status chips */}
      <div className="flex flex-wrap gap-2">
        {drones.map((d) => (
          <div
            key={d.droneId}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm shadow-sm"
          >
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: STATE_COLOUR[d.state], boxShadow: `0 0 0 3px ${STATE_COLOUR[d.state]}33` }}
            />
            <span className="font-medium text-slate-700">{d.droneId}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 capitalize">{d.state}</span>
            {d.state === 'dispatched' && (
              <span className="text-xs text-slate-400">{d.orbiting ? '(orbiting)' : '(en route)'}</span>
            )}
            <span className="text-xs text-slate-400">{Math.round(d.altitudeMeters)} m</span>
          </div>
        ))}
        {drones.length === 0 && !error && (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
            Loading…
          </div>
        )}
      </div>

      {/* Map */}
      {venue && (
        <div className="overflow-hidden rounded-xl border border-slate-200 shadow-sm">
          <MapContainer
            bounds={[
              [venue.bounds.south, venue.bounds.west],
              [venue.bounds.north, venue.bounds.east],
            ]}
            style={{ height: 440 }}
            className="w-full"
          >
            <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
            {venue.zones.map((z) => (
              <Polygon key={z.id} positions={z.polygon.map((p) => [p.lat, p.lng])} pathOptions={{ color: '#2563eb', weight: 2, fillOpacity: 0.08 }}>
                <Tooltip sticky>{z.label}</Tooltip>
              </Polygon>
            ))}
            {venue.zones.map((z) => (
              <Polyline key={`${z.id}-loop`} positions={[...z.waypoints, z.waypoints[0]].map((p) => [p.lat, p.lng])} pathOptions={{ color: '#2563eb', weight: 1, dashArray: '4 6' }} />
            ))}
            {dispatches.map((c) => (
              <span key={c.caseId}>
                <CircleMarker center={[c.point.lat, c.point.lng]} radius={7} pathOptions={{ color: '#7f1d1d', fillColor: '#ef4444', fillOpacity: 0.9 }}>
                  <Tooltip>Case last seen{c.droneIds.length === 0 ? ' (waiting for a Drone)' : ''}</Tooltip>
                </CircleMarker>
                {c.droneIds.length > 0 && (
                  <Circle center={[c.point.lat, c.point.lng]} radius={venue.orbitRadiusMeters} pathOptions={{ color: '#dc2626', weight: 1, dashArray: '3 5', fill: false }} />
                )}
              </span>
            ))}
            {drones.map((d) => (
              <Marker key={d.droneId} position={[d.position.lat, d.position.lng]} icon={droneIcon(d.state)}>
                <Popup>
                  <strong>{d.droneId}</strong>: {STATE_TEXT[d.state]}<br />
                  Altitude {Math.round(d.altitudeMeters)} m
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        {(Object.keys(STATE_COLOUR) as DroneState[]).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATE_COLOUR[s] }} />
            {STATE_TEXT[s]}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
          Case last-seen
        </span>
        <span className="text-slate-400">— Dashed blue: patrol loop</span>
      </div>
    </section>
  );
}
