import { useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../lib/api';

/** "Close Case: found elsewhere" for one open Case. The Drones are released by the backend. */
export function CloseCaseButton({ caseId, onClosed, onUnauthorized }: { caseId: string; onClosed: () => void; onUnauthorized: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function close() {
    if (!window.confirm('Close this Case because the child was found elsewhere? The Drones go back to patrol.')) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/cases/${caseId}/close`, { reason: 'found_elsewhere' });
    } catch (err) {
      if (isUnauthorized(err)) return onUnauthorized();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
    onClosed();
  }

  return (
    <div className="space-y-1">
      <button className="rounded border border-slate-400 px-3 py-1 text-sm disabled:opacity-50" disabled={busy} onClick={close}>
        Close Case: found elsewhere
      </button>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
