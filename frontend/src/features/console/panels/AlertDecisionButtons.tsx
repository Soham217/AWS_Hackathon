import { useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { ConfirmResponse, MatchAlert } from '../../../lib/types';

interface Props {
  alert: Pick<MatchAlert, 'caseId' | 'alertId' | 'status' | 'decidedAt'>;
  /** Called after a decision is stored (or after a 409, so the list shows the real state). */
  onDecided: () => void;
  /** Called with the Confirmation outputs after a confirm. The alert disappears once its Case data is deleted, so the parent shows the result. */
  onConfirmed?: (result: ConfirmResponse) => void;
  onUnauthorized: () => void;
}

/** Confirm and Dismiss for one Match Alert. Enabled only while the alert is pending. */
export function AlertDecisionButtons({ alert, onDecided, onConfirmed, onUnauthorized }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = alert.status === 'pending';

  async function decide(action: 'confirm' | 'dismiss') {
    if (
      action === 'confirm' &&
      !window.confirm('Confirm that this is the missing child? This closes the Case and sends the Drones back to patrol.')
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<ConfirmResponse>(`/alerts/${alert.caseId}/${alert.alertId}/${action}`);
      if (action === 'confirm') onConfirmed?.(res.data);
    } catch (err) {
      if (isUnauthorized(err)) return onUnauthorized();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
    onDecided();
  }

  return (
    <div className="space-y-1">
      {pending ? (
        <div className="flex gap-2">
          <button
            className="rounded bg-green-700 px-3 py-1 text-sm font-semibold text-white disabled:opacity-50"
            disabled={busy}
            onClick={() => decide('confirm')}
          >
            Confirm
          </button>
          <button className="rounded bg-slate-600 px-3 py-1 text-sm text-white disabled:opacity-50" disabled={busy} onClick={() => decide('dismiss')}>
            Dismiss
          </button>
        </div>
      ) : (
        <p className="text-sm font-semibold text-slate-600">
          {alert.status === 'confirmed' ? 'Confirmed' : 'Dismissed'}
          {alert.decidedAt ? ` at ${new Date(alert.decidedAt).toLocaleTimeString()}` : ''}
        </p>
      )}
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
