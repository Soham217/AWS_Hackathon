import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { MissionStatus, VolunteerMission, VolunteerProfile } from '../../../lib/types';

const POLL_MS = 5000;

const STATUS: Record<MissionStatus, { label: string; cls: string; dot: string }> = {
  dispatched: { label: 'New match', cls: 'bg-orange-50 text-orange-700 ring-orange-200', dot: 'bg-orange-500' },
  accepted: { label: 'Accepted', cls: 'bg-blue-50 text-blue-700 ring-blue-200', dot: 'bg-blue-500' },
  en_route: { label: 'En route', cls: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  arrived: { label: 'On scene', cls: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  searching: { label: 'Searching', cls: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
  child_found: { label: 'Child found', cls: 'bg-green-50 text-green-700 ring-green-200', dot: 'bg-green-500' },
  reuniting: { label: 'Reuniting', cls: 'bg-green-50 text-green-700 ring-green-200', dot: 'bg-green-500' },
  reunited: { label: 'Reunited', cls: 'bg-green-50 text-green-700 ring-green-200', dot: 'bg-green-500' },
  cancelled: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-600 ring-slate-200', dot: 'bg-slate-400' },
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
 * dispatched mission. The demo button seeds a mission when no live Match Alert is available.
 */
export function VolunteerPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [missions, setMissions] = useState<VolunteerMission[] | null>(null);
  const [volunteers, setVolunteers] = useState<VolunteerProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const dispatchDemo = async () => {
    setBusy(true);
    try {
      await api.post('/volunteer-missions/demo', {});
      await load();
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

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
  const onDuty = volunteers.filter((v) => v.availability !== 'off');

  return (
    <section className="mb-2 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-800">Volunteer Response</h2>
        <div className="flex items-center gap-2">
          {missions !== null && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              {active.length} active
            </span>
          )}
          <button
            onClick={dispatchDemo}
            disabled={busy}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            {busy ? 'Dispatching…' : 'Dispatch demo mission'}
          </button>
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-600">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green-100 text-[11px] text-green-700">◎</span>
        Confirming a Match Alert dispatches the child&apos;s information to every responder on duty. The first to accept leads; the rest can follow the timeline.
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {/* Responders */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">Responders</h3>
          <span className="text-xs text-slate-400">{onDuty.length} on duty · {volunteers.length} registered</span>
        </div>
        {volunteers.length === 0 ? (
          <p className="py-2 text-sm text-slate-400">No responder has joined yet. Open the volunteer app and enter the venue code.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {volunteers.map((v) => (
              <li key={v.volunteerId} className="flex items-center gap-2 rounded-full border border-slate-100 bg-slate-50 py-1 pl-1 pr-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-white">
                  {v.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                </span>
                <span className="text-xs font-medium text-slate-700">{v.name}</span>
                <span className="text-[10px] uppercase tracking-wide text-slate-400">{v.role}</span>
                <span className={`h-1.5 w-1.5 rounded-full ${v.availability === 'available' ? 'bg-green-500' : v.availability === 'busy' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {missions === null && !error && <p className="text-sm text-slate-400">Loading missions…</p>}

      {missions?.length === 0 && (
        <p className="rounded-lg border border-slate-100 bg-white py-6 text-center text-sm text-slate-400 shadow-sm">
          No volunteer mission yet. Confirm an alert or dispatch a demo mission.
        </p>
      )}

      <ul className="grid gap-3 lg:grid-cols-2">
        {[...active, ...ended].slice(0, 8).map((m) => {
          const status = STATUS[m.status];
          return (
            <li key={m.missionId} className={`animate-slide-up space-y-2 rounded-xl border bg-white p-4 shadow-card ${['reunited', 'cancelled'].includes(m.status) ? 'border-slate-100 opacity-70' : 'border-slate-200'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${status.cls}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                  {status.label}
                </span>
                <span className="text-[11px] text-slate-400">{timeAgo(m.createdAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800">{childLine(m)}</p>
                <span className="shrink-0 text-lg font-bold text-slate-700">{Math.round(m.matchScore)}</span>
              </div>
              <p className="text-xs text-slate-500">
                {m.child.zoneLabel ?? 'Venue'} · {m.claimedBy ? `accepted by ${m.claimedBy.name}` : 'waiting for a responder'}
              </p>
              {m.found && (
                <p className="rounded-lg bg-green-50 px-2.5 py-1.5 text-xs text-green-800">
                  Found: {m.found.note}
                </p>
              )}
              {m.reunited && (
                <p className="rounded-lg bg-green-50 px-2.5 py-1.5 text-xs text-green-800">
                  Reunited: {m.reunited.note}
                </p>
              )}
              <div className="flex items-center justify-between border-t border-slate-50 pt-2">
                <span className="text-[10px] text-slate-300">{m.demo ? 'demo mission' : `mission ${m.missionId.slice(0, 8)}`}</span>
                {!['reunited', 'cancelled'].includes(m.status) && (
                  <button onClick={() => cancel(m)} className="text-[11px] font-medium text-slate-400 transition-colors hover:text-red-600">
                    Cancel
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
