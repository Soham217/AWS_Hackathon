import { useCallback, useEffect, useState } from 'react';
import { Panel } from '../../../components/Panel';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { MissionStatus, VolunteerMission, VolunteerProfile } from '../../../lib/types';

const POLL_MS = 5000;

const STATUS: Record<MissionStatus, { label: string; cls: string; dot: string }> = {
  dispatched: { label: 'New match', cls: 'bg-accent-soft text-accent ring-accent/20', dot: 'bg-accent' },
  accepted: { label: 'Accepted', cls: 'bg-blue-soft text-blue ring-blue/20', dot: 'bg-blue' },
  en_route: { label: 'En route', cls: 'bg-amber-soft text-amber ring-amber/25', dot: 'bg-amber' },
  arrived: { label: 'On scene', cls: 'bg-amber-soft text-amber ring-amber/25', dot: 'bg-amber' },
  searching: { label: 'Searching', cls: 'bg-blue-soft text-blue ring-blue/20', dot: 'bg-blue' },
  child_found: { label: 'Child found', cls: 'bg-mint-soft text-mint ring-mint/20', dot: 'bg-mint' },
  reuniting: { label: 'Reuniting', cls: 'bg-mint-soft text-mint ring-mint/20', dot: 'bg-mint' },
  reunited: { label: 'Reunited', cls: 'bg-mint-soft text-mint ring-mint/20', dot: 'bg-mint' },
  cancelled: { label: 'Cancelled', cls: 'bg-paper-dim text-muted ring-line', dot: 'bg-muted' },
};

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function childLine(m: VolunteerMission): string {
  const age = m.child.portfolio.approximateAge ? `About ${m.child.portfolio.approximateAge}` : 'Child';
  const clothes = m.child.portfolio.clothing.slice(0, 2).map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ');
  return clothes ? `${age} · ${clothes}` : age;
}

/**
 * The coordinator's side of the volunteer response: who is on duty and what happened to every
 * dispatched mission.
 */
export function VolunteerPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [missions, setMissions] = useState<VolunteerMission[] | null>(null);
  const [volunteers, setVolunteers] = useState<VolunteerProfile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [missionRes, volunteerRes] = await Promise.all([
        api.get<{ missions: VolunteerMission[] }>('/volunteer-missions'),
        api.get<{ volunteers: VolunteerProfile[] }>('/volunteers'),
      ]);
      setMissions(missionRes.data.missions);
      setVolunteers(volunteerRes.data.volunteers);
      setError(null);
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    }
  }, [onUnauthorized]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, POLL_MS);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [load]);

  const cancel = async (mission: VolunteerMission) => {
    if (!window.confirm(`Cancel this mission for ${childLine(mission)}?`)) return;
    try {
      await api.post(`/volunteer-missions/${mission.missionId}/cancel`, {});
      await load();
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    }
  };

  const active = (missions ?? []).filter((m) => !['reunited', 'cancelled'].includes(m.status));
  const ended = (missions ?? []).filter((m) => ['reunited', 'cancelled'].includes(m.status));
  // A responder who joins again from a new device gets a new token record; show one row per person.
  const people = [...new Map(volunteers.map((v) => [`${v.name}|${v.phone}|${v.role}`, v])).values()];
  const onDuty = people.filter((v) => v.availability !== 'off');

  return (
    <Panel
      title="Volunteer Response"
      count={missions !== null ? active.length : undefined}
      className="space-y-4"
    >
      <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-card px-4 py-3 text-[12.5px] leading-5 text-muted shadow-card">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-mint-soft text-[11px] text-mint">◎</span>
        Confirming a Match Alert dispatches the child&apos;s information to every responder on duty. The first to accept leads; the rest can follow the timeline.
      </div>

      {error && <p className="rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">{error}</p>}

      {/* Responders */}
      <div className="rounded-2xl border border-line bg-card p-4 shadow-card">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-ink">Responders</h3>
          <span className="text-[11px] text-muted">{onDuty.length} on duty · {people.length} registered</span>
        </div>
        {people.length === 0 ? (
          <p className="py-2 text-[13px] text-muted">No responder has joined yet. Open the volunteer app and enter the venue code.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {people.map((v) => (
              <li key={v.volunteerId} className="flex items-center gap-2 rounded-full border border-line bg-paper py-1 pl-1 pr-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-white">
                  {v.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                </span>
                <span className="text-xs font-medium text-ink">{v.name}</span>
                <span className="text-[10px] uppercase tracking-wide text-muted">{v.role}</span>
                <span className={`h-1.5 w-1.5 rounded-full ${v.availability === 'available' ? 'bg-mint' : v.availability === 'busy' ? 'bg-amber' : 'bg-line-strong'}`} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {missions === null && !error && <p className="text-sm text-muted">Loading missions…</p>}

      {missions?.length === 0 && (
        <p className="rounded-2xl border border-line bg-card py-7 text-center text-sm text-muted shadow-card">
          No volunteer mission yet. Confirming a Match Alert dispatches the child&apos;s information to the response team.
        </p>
      )}

      <ul className="grid gap-3">
        {[...active, ...ended].slice(0, 10).map((m) => {
          const status = STATUS[m.status];
          const finished = ['reunited', 'cancelled'].includes(m.status);
          return (
            <li key={m.missionId} className={`animate-slide-up space-y-2 rounded-2xl border bg-card p-4 shadow-card ${finished ? 'border-line/60 opacity-70' : 'border-line'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${status.cls}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                  {status.label}
                </span>
                <span className="text-[11px] text-muted">{timeAgo(m.createdAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13.5px] font-semibold text-ink">{childLine(m)}</p>
                <span className="shrink-0 font-display text-lg font-bold text-ink">{Math.round(m.matchScore)}</span>
              </div>
              <p className="text-[11.5px] text-muted">
                {m.child.zoneLabel ?? 'Venue'} · {m.claimedBy ? `accepted by ${m.claimedBy.name}` : 'waiting for a responder'}
              </p>
              {m.found && (
                <p className="rounded-xl bg-mint-soft px-2.5 py-1.5 text-[11.5px] leading-5 text-mint">
                  Found: {m.found.note}
                </p>
              )}
              {m.reunited && (
                <p className="rounded-xl bg-mint-soft px-2.5 py-1.5 text-[11.5px] leading-5 text-mint">
                  Reunited: {m.reunited.note}
                </p>
              )}
              <div className="flex items-center justify-between border-t border-line/60 pt-2">
                <span className="text-[10px] text-muted/60">mission {m.missionId.slice(0, 8)}</span>
                {!finished && (
                  <button onClick={() => cancel(m)} className="text-[11px] font-medium text-muted transition-colors hover:text-danger">
                    Cancel
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
