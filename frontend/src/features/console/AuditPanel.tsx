import { useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../lib/api';
import { describeAudit } from './auditLabels';
import type { AuditEntry } from './auditLabels';

/** Per-Case "Activity" list: who viewed or acted on the Case and when (ticket 11). Loads on demand, so reading it adds no polling. */
export function AuditPanel({ caseId, onUnauthorized }: { caseId: string; onUnauthorized: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next) return;
    try {
      const res = await api.get<{ entries: AuditEntry[] }>(`/cases/${caseId}/audit`);
      setEntries(res.data.entries);
      setError(null);
    } catch (err) {
      if (isUnauthorized(err)) onUnauthorized();
      else setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-1.5 text-sm">
      <button className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink" onClick={toggle}>
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3.5 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {open ? 'Hide activity' : 'Activity'}
      </button>
      {open && error && <p className="rounded-lg bg-danger-soft p-2 text-xs text-danger">{error}</p>}
      {open && entries?.length === 0 && <p className="text-xs text-muted">No activity recorded.</p>}
      {open && entries && entries.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-paper px-3 py-2 text-[11px] leading-5 text-ink-soft">
          {entries.map((e) => (
            <li key={e.eventId}>
              <span className="text-muted">{new Date(e.timestamp).toLocaleTimeString()}</span> · {e.actor}: {describeAudit(e)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}