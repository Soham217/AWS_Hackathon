import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { AttributeReasoning, ConfirmResponse, MatchAlert } from '../../../lib/types';
import { AlertDecisionButtons } from './AlertDecisionButtons';
import { AlertLocationMap } from './AlertLocationMap';
import { ConfirmationResultCard } from './ConfirmationResultCard';
import { FaceSignalBadge } from './FaceSignalBadge';

const POLL_MS = 4000;

function MatchMark({ match }: { match: AttributeReasoning['match'] }) {
  if (match === true) return <span className="font-semibold text-green-700">yes</span>;
  if (match === false) return <span className="font-semibold text-red-700">no</span>;
  return <span className="text-slate-500">unknown</span>;
}

/** Ranked Match Alerts of all open Cases. Confirm and Dismiss are in AlertDecisionButtons. */
export function MatchAlertsPanel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [alerts, setAlerts] = useState<MatchAlert[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ConfirmResponse[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ alerts: MatchAlert[] }>('/alerts?includeDecided=true');
      setAlerts(res.data.alerts);
      setError(null);
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    }
  }, [onUnauthorized]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  return (
    <section className="mb-6 space-y-3">
      <h2 className="text-lg font-semibold">Match Alerts</h2>
      <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">
        Human confirmation is required. Face matching is less reliable on children.
      </p>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {results.map((r) => (
        <ConfirmationResultCard key={r.alertId} result={r} />
      ))}
      {alerts === null && !error && <p className="text-slate-500">Loading...</p>}
      {alerts?.length === 0 && <p className="text-slate-500">No Match Alerts.</p>}
      <ul className="grid gap-3 lg:grid-cols-2">
        {alerts?.map((a) => (
          <li key={a.alertId} className={`space-y-2 rounded border bg-white p-3 shadow-sm ${a.status === 'pending' ? '' : 'opacity-60'}`}>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold">{Math.round(a.matchScore)}</span>
              <span className="text-xs text-slate-500">
                Case {a.caseId.slice(0, 8)} · video {a.videoTimestampSeconds.toFixed(1)} s · {new Date(a.createdAt).toLocaleTimeString()}
              </span>
            </div>
            <img src={a.annotatedFrameUrl} alt="Annotated frame with the Candidate boxed" className="w-full rounded border" loading="lazy" />
            <AlertLocationMap location={a.location} reason={a.locationReason} />
            <FaceSignalBadge signals={a.signals} matchScore={a.matchScore} />
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th>Attribute</th>
                  <th>Expected</th>
                  <th>Observed</th>
                  <th>Match</th>
                </tr>
              </thead>
              <tbody>
                {a.attributes.map((t, i) => (
                  <tr key={`${t.name}-${i}`} className="border-t">
                    <td className="pr-2">{t.name}</td>
                    <td className="pr-2">{t.expected}</td>
                    <td className="pr-2">{t.observed}</td>
                    <td>
                      <MatchMark match={t.match} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm text-slate-700">{a.reasoning}</p>
            <AlertDecisionButtons alert={a} onDecided={load} onConfirmed={(r) => setResults((prev) => [r, ...prev])} onUnauthorized={onUnauthorized} />
          </li>
        ))}
      </ul>
    </section>
  );
}
