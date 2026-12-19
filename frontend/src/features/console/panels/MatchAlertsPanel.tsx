import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { AttributeReasoning, ConfirmResponse, MatchAlert } from '../../../lib/types';
import { AlertDecisionButtons } from './AlertDecisionButtons';
import { AlertLocationMap } from './AlertLocationMap';
import { ConfirmationResultCard } from './ConfirmationResultCard';
import { FaceSignalBadge } from './FaceSignalBadge';

const POLL_MS = 4000;

function MatchMark({ match }: { match: AttributeReasoning['match'] }) {
  if (match === true)  return <span className="inline-flex items-center gap-1 font-semibold text-green-700"><span>✓</span>yes</span>;
  if (match === false) return <span className="inline-flex items-center gap-1 font-semibold text-red-700"><span>✗</span>no</span>;
  return <span className="text-slate-400">—</span>;
}

/** Score badge — colour shifts from slate → amber → green as score rises */
function ScoreBadge({ score }: { score: number }) {
  const pct = Math.min(100, Math.max(0, score));
  const colour =
    pct >= 75 ? 'bg-green-100 text-green-800 ring-green-200' :
    pct >= 50 ? 'bg-amber-100 text-amber-800 ring-amber-200' :
                'bg-slate-100 text-slate-700 ring-slate-200';
  return (
    <span className={`inline-flex items-baseline gap-0.5 rounded-full px-3 py-1 text-2xl font-bold ring-1 ${colour}`}>
      {Math.round(pct)}
      <span className="text-xs font-normal opacity-60">/ 100</span>
    </span>
  );
}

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
    return () => { clearTimeout(first); clearInterval(id); };
  }, [load]);

  return (
    <section className="mb-2 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-800">Match Alerts</h2>
        {alerts !== null && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            {alerts.length}
          </span>
        )}
      </div>

      {/* Disclaimer */}
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
        <svg className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
        </svg>
        Human confirmation is required. Face matching is less reliable on children.
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {/* Confirmation results (animate in) */}
      {results.map((r) => (
        <div key={r.alertId} className="animate-slide-up">
          <ConfirmationResultCard result={r} />
        </div>
      ))}

      {alerts === null && !error && (
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
          Loading…
        </div>
      )}
      {alerts?.length === 0 && (
        <p className="rounded-lg border border-slate-100 bg-white py-6 text-center text-sm text-slate-400 shadow-sm">
          No match alerts
        </p>
      )}

      <ul className="grid gap-3 lg:grid-cols-2">
        {alerts?.map((a) => (
          <li
            key={a.alertId}
            className={`animate-slide-up space-y-3 rounded-xl border bg-white p-4 shadow-card transition-all duration-200 ${
              a.status === 'pending'
                ? 'border-slate-200 hover:shadow-card-hover'
                : 'border-slate-100 opacity-60'
            }`}
          >
            {/* Score + meta */}
            <div className="flex items-center justify-between">
              <ScoreBadge score={a.matchScore} />
              <span className="text-right text-xs text-slate-400">
                Case {a.caseId.slice(0, 8)}<br />
                {a.videoTimestampSeconds.toFixed(1)} s · {new Date(a.createdAt).toLocaleTimeString()}
              </span>
            </div>

            {/* Annotated frame */}
            <img
              src={a.annotatedFrameUrl}
              alt="Annotated frame with the candidate boxed"
              className="w-full rounded-lg border border-slate-100 object-cover"
              loading="lazy"
            />

            <AlertLocationMap location={a.location} reason={a.locationReason} />
            <FaceSignalBadge signals={a.signals} matchScore={a.matchScore} />

            {/* Attribute table */}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-400">
                  <th className="pb-1">Attribute</th>
                  <th className="pb-1">Expected</th>
                  <th className="pb-1">Observed</th>
                  <th className="pb-1">Match</th>
                </tr>
              </thead>
              <tbody>
                {a.attributes.map((attr, i) => (
                  <tr key={`${attr.name}-${i}`} className="border-t border-slate-50">
                    <td className="py-1 pr-2 font-medium text-slate-600">{attr.name}</td>
                    <td className="py-1 pr-2 text-slate-500">{attr.expected}</td>
                    <td className="py-1 pr-2 text-slate-700">{attr.observed}</td>
                    <td className="py-1"><MatchMark match={attr.match} /></td>
                  </tr>
                ))}
              </tbody>
            </table>

            <p className="text-sm leading-relaxed text-slate-600">{a.reasoning}</p>

            <AlertDecisionButtons
              alert={a}
              onDecided={load}
              onConfirmed={(r) => setResults((prev) => [r, ...prev])}
              onUnauthorized={onUnauthorized}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
