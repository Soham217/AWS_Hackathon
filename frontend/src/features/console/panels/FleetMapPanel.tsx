import { useEffect, useRef, useState } from 'react';
import { mapContainerId, mapplsReady, removeLayer, removeMap } from '../../../lib/mapplsLoader';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';

/* eslint-disable @typescript-eslint/no-explicit-any */

type DroneState = 'patrolling' | 'dispatched' | 'returning';
interface LatLng { lat: number; lng: number }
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
interface DispatchInfo { caseId: string; point: LatLng; droneIds: string[] }
interface Venue {
  name: string;
  bounds: { south: number; west: number; north: number; east: number };
  orbitRadiusMeters: number;
  zones: { id: string; label: string; polygon: LatLng[]; waypoints: LatLng[] }[];
}

const POLL_MS = 1000;
const STATE_COLOUR: Record<DroneState, string> = {
  patrolling: '#16a34a',
  dispatched: '#dc2626',
  returning: '#d97706',
};
const STATE_TEXT: Record<DroneState, string> = {
  patrolling: 'Patrolling its zone',
  dispatched: 'Dispatched to a Case',
  returning: 'Returning to patrol',
};

/** Venue Mappls map: patrol zones, live drone positions, and Case last-seen points. */
export function FleetMapPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [venue, setVenue] = useState<Venue | null>(null);
  const [drones, setDrones] = useState<DroneStatus[]>([]);
  const [dispatches, setDispatches] = useState<DispatchInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => { onUnauthorizedRef.current = onUnauthorized; }, [onUnauthorized]);

  // Map refs
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  // True once the map style has loaded; overlays can only be added after that.
  const [mapReady, setMapReady] = useState(false);
  // Per-drone marker: droneId → { marker, state } (the marker is recreated when the state, and so the colour, changes)
  const droneMarkersRef = useRef<Map<string, { marker: any; state: DroneState }>>(new Map());
  // Per-case layers: caseId → { pin, circle }
  const caseLayersRef = useRef<Map<string, { pin: any; circle: any }>>(new Map());

  // ── Data polling ──────────────────────────────────────────────────────────
  useEffect(() => {
    let stopped = false;
    let busy = false;

    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await api.get<{ drones: DroneStatus[]; dispatches: DispatchInfo[] }>('/drones');
        if (!stopped) { setDrones(res.data.drones); setDispatches(res.data.dispatches); setError(null); }
      } catch (err) {
        if (isUnauthorized(err)) onUnauthorizedRef.current();
        else if (!stopped) setError(errorMessage(err));
      } finally { busy = false; }
    };

    api.get<Venue>('/venue')
      .then((r) => !stopped && setVenue(r.data))
      .catch((err) => isUnauthorized(err) ? onUnauthorizedRef.current() : setError(errorMessage(err)));

    const first = setTimeout(load, 0);
    const id = setInterval(load, POLL_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(id); };
  }, []);

  // ── Initialise map when venue loads ───────────────────────────────────────
  useEffect(() => {
    if (!venue) return;
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    const droneMarkers = droneMarkersRef.current;
    const caseLayers = caseLayersRef.current;

    mapplsReady()
      .then(() => {
        if (cancelled || mapRef.current) return;
        try {
          const { mappls } = window;

          const centerLat = (venue.bounds.south + venue.bounds.north) / 2;
          const centerLng = (venue.bounds.west + venue.bounds.east) / 2;

          const map = new mappls.Map(mapContainerId(container), {
            center: { lat: centerLat, lng: centerLng },
            zoom: 17,
            zoomControl: true,
            scrollWheelZoom: true,
            location: false,
          });
          mapRef.current = map;

          // Draw zones and patrol loops once the map style is ready, then allow the marker effects to run.
          map.addListener('load', () => {
            if (cancelled) return;
            for (const z of venue.zones) {
              // Zone polygon
              new mappls.Polygon({
                map,
                paths: z.polygon.map((p) => ({ lat: p.lat, lng: p.lng })),
                strokeColor: '#2563eb',
                strokeOpacity: 0.8,
                strokeWeight: 2,
                fillColor: '#3b82f6',
                fillOpacity: 0.08,
              });

              // Patrol waypoint loop (dashed polyline)
              const loopPath = [...z.waypoints, z.waypoints[0]].map((p) => ({ lat: p.lat, lng: p.lng }));
              new mappls.Polyline({
                map,
                path: loopPath,
                strokeColor: '#2563eb',
                strokeOpacity: 0.5,
                strokeWeight: 1,
                strokeDasharray: '4 6',
              });
            }
            setMapReady(true);
          });
        } catch (err) {
          // A broken map SDK must never take the whole console down.
          mapRef.current = null;
          container.innerHTML = '';
          setMapError(err instanceof Error ? err.message : 'the map could not start');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setMapError(err instanceof Error ? err.message : 'the map SDK did not load');
      });

    return () => {
      cancelled = true;
      removeMap(mapRef.current);
      mapRef.current = null;
      droneMarkers.clear();
      caseLayers.clear();
      setMapReady(false);
    };
  }, [venue]);

  // ── Update drone markers on each poll ─────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const { mappls } = window;
    if (!mapReady || !map || !mappls) return;

    const seen = new Set<string>();
    for (const d of drones) {
      seen.add(d.droneId);
      const existing = droneMarkersRef.current.get(d.droneId);

      if (existing && existing.state === d.state) {
        existing.marker.setPosition({ lat: d.position.lat, lng: d.position.lng });
        continue;
      }
      // New drone, or its state changed: (re)create the marker so its colour and popup match.
      if (existing) removeLayer(map, existing.marker);
      const colour = STATE_COLOUR[d.state];
      const marker = new mappls.Marker({
        map,
        position: { lat: d.position.lat, lng: d.position.lng },
        icon: {
          url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8" fill="${colour}" stroke="white" stroke-width="2.5"/></svg>`
          )}`,
          scaledSize: { width: 20, height: 20 },
        },
        popupHtml: `<strong>${d.droneId}</strong>: ${STATE_TEXT[d.state]}<br/>Alt ${Math.round(d.altitudeMeters)} m`,
      });
      droneMarkersRef.current.set(d.droneId, { marker, state: d.state });
    }

    // Remove markers for drones no longer in the list
    for (const [id, entry] of droneMarkersRef.current) {
      if (!seen.has(id)) {
        removeLayer(map, entry.marker);
        droneMarkersRef.current.delete(id);
      }
    }
  }, [drones, mapReady]);

  // ── Update case last-seen pins ─────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const { mappls } = window;
    if (!mapReady || !map || !mappls) return;

    const seen = new Set<string>();
    for (const c of dispatches) {
      seen.add(c.caseId);
      if (!caseLayersRef.current.has(c.caseId)) {
        const pin = new mappls.Marker({
          map,
          position: { lat: c.point.lat, lng: c.point.lng },
          icon: {
            url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6" fill="#ef4444" stroke="#7f1d1d" stroke-width="2"/></svg>`
            )}`,
            scaledSize: { width: 16, height: 16 },
          },
          popupHtml: `<span style="font-size:11px">Case last seen${c.droneIds.length === 0 ? ' (waiting for drone)' : ''}</span>`,
        });
        const circle = new mappls.Circle({
          map,
          center: { lat: c.point.lat, lng: c.point.lng },
          radius: venue?.orbitRadiusMeters ?? 30,
          strokeColor: '#dc2626',
          strokeOpacity: 0.6,
          strokeWeight: 1,
          fillOpacity: 0,
        });
        caseLayersRef.current.set(c.caseId, { pin, circle });
      }
    }

    // Remove layers for closed cases
    for (const [id, layers] of caseLayersRef.current) {
      if (!seen.has(id)) {
        removeLayer(map, layers.pin);
        removeLayer(map, layers.circle);
        caseLayersRef.current.delete(id);
      }
    }
  }, [dispatches, venue?.orbitRadiusMeters, mapReady]);

  return (
    <section className="space-y-3">
      {/* Header */}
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
          <div key={d.droneId} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm shadow-sm">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATE_COLOUR[d.state], boxShadow: `0 0 0 3px ${STATE_COLOUR[d.state]}33` }} />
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
        <div className="relative overflow-hidden rounded-xl border border-slate-200 shadow-sm">
          <div ref={containerRef} style={{ height: 440 }} className="w-full" aria-label="Drone fleet map" />
          {mapError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-50/95 p-6 text-center">
              <span className="text-2xl">🗺️</span>
              <p className="text-sm font-medium text-slate-600">The map could not start</p>
              <p className="max-w-sm text-xs text-slate-400">{mapError}. The rest of the console keeps working.</p>
            </div>
          )}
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
