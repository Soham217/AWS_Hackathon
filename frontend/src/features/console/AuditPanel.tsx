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
    <div className="space-y-1 text-sm">
      <button className="text-slate-600 underline" onClick={toggle}>
        {open ? 'Hide activity' : 'Activity'}
      </button>
      {open && error && <p className="rounded bg-red-50 p-2 text-red-700">{error}</p>}
      {open && entries?.length === 0 && <p className="text-slate-500">No activity recorded.</p>}
      {open && entries && entries.length > 0 && (
        <ul className="space-y-0.5 text-xs text-slate-700">
          {entries.map((e) => (
            <li key={e.eventId}>
              <span className="text-slate-500">{new Date(e.timestamp).toLocaleTimeString()}</span> {e.actor}: {describeAudit(e)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}