import { useCallback, useEffect, useRef, useState } from 'react';
import { Panel } from '../../../components/Panel';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import { env } from '../../../lib/env';

interface FeedInfo {
  streamUrl: string;
  expiresInSeconds: number;
  contentType: string;
}

interface Drone {
  droneId: string;
  state: 'patrolling' | 'dispatched' | 'returning';
  altitudeMeters: number;
  assignedCaseId: string | null;
}

/**
 * The coordinator's drone view: the aerial footage streamed by the backend with a live HUD.
 * `GET /drone-feed` needs the Cognito token; the signed stream URL it returns feeds the video element.
 */
export function DroneFeedPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [feed, setFeed] = useState<FeedInfo | null>(null);
  const [drones, setDrones] = useState<Drone[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const [videoKey, setVideoKey] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const loadFeed = useCallback(async () => {
    try {
      const res = await api.get<FeedInfo>('/drone-feed');
      setFeed(res.data);
      setError(null);
      setVideoKey((k) => k + 1);
      clearTimeout(refreshTimer.current);
      // Refresh before the signed link expires (the video keeps playing from its buffer).
      refreshTimer.current = setTimeout(() => void loadFeed(), Math.max(60, res.data.expiresInSeconds - 60) * 1000);
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void loadFeed();
    return () => clearTimeout(refreshTimer.current);
  }, [loadFeed]);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await api.get<{ drones: Drone[] }>('/drones');
        if (!stopped) setDrones(res.data.drones);
      } catch {
        // the feed panel keeps the last state; the fleet panel reports its own errors
      }
    };
    void load();
    const id = setInterval(load, 4000);
    return () => { stopped = true; clearInterval(id); };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const lead = drones.find((d) => d.state === 'dispatched') ?? drones[0];
  const searching = lead?.state === 'dispatched';
  const videoUrl = feed ? `${env.apiBaseUrl.replace(/\/+$/, '')}${feed.streamUrl}` : null;

  return (
    <Panel
      title="Drone Feed"
      action={
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${searching ? 'bg-accent-soft text-accent' : 'bg-mint-soft text-mint'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${searching ? 'bg-accent' : 'bg-mint'}`} />
          {searching ? 'Searching' : 'Patrol'}
        </span>
      }
    >
      <div className="overflow-hidden rounded-2xl border border-line bg-ink shadow-card">
        <div className="relative aspect-video w-full overflow-hidden bg-ink">
          {videoUrl && !error ? (
            <video
              key={videoKey}
              src={videoUrl}
              autoPlay
              muted
              loop
              playsInline
              onError={() => void loadFeed()}
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="text-2xl">🛰️</span>
              <p className="text-[12px] font-semibold text-white/70">Drone feed unavailable</p>
              <p className="max-w-[240px] text-[10.5px] leading-4 text-white/40">{error ?? 'Waiting for the stream…'}</p>
            </div>
          )}

          {/* tint + scan line */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-ink/55 via-transparent to-ink/75" />
          {videoUrl && !error ? <div className="animate-scan pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-transparent via-mint/10 to-transparent" /> : null}

          {/* HUD top */}
          <div className="absolute inset-x-0 top-0 flex items-start justify-between p-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink/70 px-2 py-1 backdrop-blur-sm">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-danger" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
              </span>
              <span className="font-mono text-[9.5px] font-bold tracking-[0.14em] text-white">LIVE</span>
            </span>
            <span className="rounded-full bg-ink/70 px-2 py-1 font-mono text-[9.5px] tabular-nums text-white/80 backdrop-blur-sm">
              {clock.toLocaleTimeString([], { hour12: false })}
            </span>
          </div>

          {/* reticle */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <svg width="92" height="92" viewBox="0 0 100 100" fill="none" className="opacity-70" aria-hidden="true">
              <path d="M50 16v18M50 66v18M16 50h18M66 50h18" stroke="white" strokeWidth="1.1" strokeLinecap="round" />
              <circle cx="50" cy="50" r="17" stroke="white" strokeOpacity="0.45" strokeWidth="0.9" />
              <circle cx="50" cy="50" r="1.8" fill="#FF6B3D" />
            </svg>
          </div>

          {/* HUD bottom */}
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between p-3">
            <div>
              <p className="font-mono text-[10px] font-bold tracking-wide text-white">{lead?.droneId ?? 'DRONE-1'}</p>
              <p className="font-mono text-[9px] text-white/55">ALT {Math.round(lead?.altitudeMeters ?? 0)} m · AERIAL CAM</p>
            </div>
            <span className={`rounded-full px-2 py-1 font-mono text-[9px] font-bold tracking-wide text-white ${searching ? 'bg-accent' : 'bg-mint'}`}>
              {searching ? 'SEARCHING' : 'PATROL'}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-2">
          <span className="font-mono text-[9.5px] text-white/45">
            {searching && lead?.assignedCaseId ? `CASE ${lead.assignedCaseId.slice(0, 8).toUpperCase()}` : 'NO ACTIVE SEARCH'}
          </span>
          <span className="flex items-center gap-1.5 font-mono text-[9.5px] text-white/45">
            <span className="h-1 w-1 rounded-full bg-mint" />
            STREAM {feed ? 'OK' : 'WAIT'}
          </span>
        </div>
      </div>
    </Panel>
  );
}
