import { useCallback, useEffect, useState } from 'react';
import { PortfolioView } from '../../components/PortfolioView';
import { Panel } from '../../components/Panel';
import { AuditPanel } from './AuditPanel';
import { CloseCaseButton } from './CloseCaseButton';
import { api, errorMessage, isUnauthorized } from '../../lib/api';
import type { Case } from '../../lib/types';

const POLL_MS = 5000;

/** Lists open Cases with their Portfolio. Polls the API. */
export function OpenCases({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [cases, setCases] = useState<Case[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ cases: Case[] }>('/cases');
      setCases(res.data.cases);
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
    <Panel title="Open Cases" count={cases?.length} className="space-y-4">
      {error && (
        <p className="rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">{error}</p>
      )}
      {cases === null && !error && (
        <div className="flex items-center gap-2 text-sm text-muted">
          <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
          Loading…
        </div>
      )}
      {cases?.length === 0 && (
        <p className="rounded-2xl border border-line bg-card py-7 text-center text-sm text-muted shadow-card">
          No open cases
        </p>
      )}

      <ul className="grid gap-3 md:grid-cols-2">
        {cases?.map((c) => (
          <li
            key={c.caseId}
            className="animate-slide-up space-y-3 rounded-2xl border border-line bg-card p-4 shadow-card transition-shadow duration-200 hover:shadow-card-hover"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {/* live indicator */}
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-blue opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-blue" />
                </span>
                <span className="text-[11px] font-medium text-muted">
                  {new Date(c.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <span className="rounded-full bg-paper-dim px-2.5 py-0.5 text-[11px] text-muted">
                {c.zone ?? 'zone?'} · {c.language}
              </span>
            </div>

            <PortfolioView portfolio={c.portfolio} />
            <CloseCaseButton caseId={c.caseId} onClosed={load} onUnauthorized={onUnauthorized} />
            <AuditPanel caseId={c.caseId} onUnauthorized={onUnauthorized} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
