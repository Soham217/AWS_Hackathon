import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { AttributeReasoning, ConfirmResponse, MatchAlert } from '../../../lib/types';
import { Panel } from '../../../components/Panel';
import { AlertDecisionButtons } from './AlertDecisionButtons';
import { AlertLocationMap } from './AlertLocationMap';
import { ConfirmationResultCard } from './ConfirmationResultCard';
import { FaceSignalBadge } from './FaceSignalBadge';

const POLL_MS = 4000;

function MatchMark({ match }: { match: AttributeReasoning['match'] }) {
  if (match === true)  return <span className="inline-flex items-center gap-1 font-semibold text-mint"><span>✓</span>yes</span>;
  if (match === false) return <span className="inline-flex items-center gap-1 font-semibold text-danger"><span>✗</span>no</span>;
  return <span className="text-muted/60">—</span>;
}

/** Score badge — colour shifts from neutral → amber → mint as the score rises. */
function ScoreBadge({ score }: { score: number }) {
  const pct = Math.min(100, Math.max(0, score));
  const colour =
    pct >= 75 ? 'bg-mint-soft text-mint ring-mint/20' :
    pct >= 50 ? 'bg-amber-soft text-amber ring-amber/25' :
                'bg-paper-dim text-muted ring-line';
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
    <Panel title="Match Alerts" count={alerts?.length} className="space-y-4">
      {/* Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-amber/25 bg-amber-soft/60 px-4 py-3 text-[12.5px] leading-5 text-ink-soft">
        <svg className="mt-0.5 h-4 w-4 shrink-0 text-amber" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
        </svg>
        Human confirmation is required. Face matching is less reliable on children.
      </div>

      {error && (
        <p className="rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">{error}</p>
      )}

      {/* Confirmation results (animate in) */}
      {results.map((r) => (
        <div key={r.alertId} className="animate-slide-up">
          <ConfirmationResultCard result={r} />
        </div>
      ))}

      {alerts === null && !error && (
        <div className="flex items-center gap-2 text-sm text-muted">
          <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
          Loading…
        </div>
      )}
      {alerts?.length === 0 && (
        <p className="rounded-2xl border border-line bg-card py-7 text-center text-sm text-muted shadow-card">
          No match alerts
        </p>
      )}

      <ul className="grid gap-3 lg:grid-cols-2">
        {alerts?.map((a) => (
          <li
            key={a.alertId}
            className={`animate-slide-up space-y-3 rounded-2xl border bg-card p-4 shadow-card transition-all duration-200 ${
              a.status === 'pending'
                ? 'border-line hover:shadow-card-hover'
                : 'border-line/60 opacity-60'
            }`}
          >
            {/* Score + meta */}
            <div className="flex items-center justify-between gap-2">
              <ScoreBadge score={a.matchScore} />
              <span className="text-right text-[11px] leading-5 text-muted">
                Case {a.caseId.slice(0, 8)}<br />
                {a.videoTimestampSeconds.toFixed(1)} s · {new Date(a.createdAt).toLocaleTimeString()}
              </span>
            </div>

            {/* Annotated frame */}
            <img
              src={a.annotatedFrameUrl}
              alt="Annotated frame with the candidate boxed"
              className="w-full rounded-xl border border-line object-cover"
              loading="lazy"
            />

            <AlertLocationMap location={a.location} reason={a.locationReason} />
            <FaceSignalBadge signals={a.signals} matchScore={a.matchScore} />

            {/* Attribute table */}
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] font-bold uppercase tracking-wide text-muted">
                  <th className="pb-1.5">Attribute</th>
                  <th className="pb-1.5">Expected</th>
                  <th className="pb-1.5">Observed</th>
                  <th className="pb-1.5">Match</th>
                </tr>
              </thead>
              <tbody>
                {a.attributes.map((attr, i) => (
                  <tr key={`${attr.name}-${i}`} className="border-t border-line/60">
                    <td className="py-1.5 pr-2 font-medium text-ink-soft">{attr.name}</td>
                    <td className="py-1.5 pr-2 text-muted">{attr.expected}</td>
                    <td className="py-1.5 pr-2 text-ink">{attr.observed}</td>
                    <td className="py-1.5"><MatchMark match={attr.match} /></td>
                  </tr>
                ))}
              </tbody>
            </table>

            <p className="text-[13px] leading-6 text-ink-soft">{a.reasoning}</p>

            <AlertDecisionButtons
              alert={a}
              onDecided={load}
              onConfirmed={(r) => setResults((prev) => [r, ...prev])}
              onUnauthorized={onUnauthorized}
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
