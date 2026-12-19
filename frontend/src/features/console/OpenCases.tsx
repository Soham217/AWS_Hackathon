import { useCallback, useEffect, useState } from 'react';
import { PortfolioView } from '../../components/PortfolioView';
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
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Open Cases</h2>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {cases === null && !error && <p className="text-slate-500">Loading...</p>}
      {cases?.length === 0 && <p className="text-slate-500">No open Cases.</p>}
      <ul className="grid gap-3 md:grid-cols-2">
        {cases?.map((c) => (
          <li key={c.caseId} className="space-y-2 rounded border bg-white p-3 shadow-sm">
            <div className="flex justify-between text-xs text-slate-500">
              <span>{new Date(c.createdAt).toLocaleTimeString()}</span>
              <span>{c.zone ?? 'zone not given'} · {c.language}</span>
            </div>
            <PortfolioView portfolio={c.portfolio} />
            <CloseCaseButton caseId={c.caseId} onClosed={load} onUnauthorized={onUnauthorized} />
            <AuditPanel caseId={c.caseId} onUnauthorized={onUnauthorized} />
          </li>
        ))}
      </ul>
    </section>
  );
}
