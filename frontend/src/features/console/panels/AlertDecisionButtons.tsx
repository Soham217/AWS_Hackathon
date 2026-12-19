import { useState } from 'react';
import { api, errorMessage, isUnauthorized } from '../../../lib/api';
import type { ConfirmResponse, MatchAlert } from '../../../lib/types';

interface Props {
  alert: Pick<MatchAlert, 'caseId' | 'alertId' | 'status' | 'decidedAt'>;
  onDecided: () => void;
  onConfirmed?: (result: ConfirmResponse) => void;
  onUnauthorized: () => void;
}

/** Confirm and Dismiss for one Match Alert. Enabled only while the alert is pending. */
export function AlertDecisionButtons({ alert, onDecided, onConfirmed, onUnauthorized }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = alert.status === 'pending';

  async function decide(action: 'confirm' | 'dismiss') {
    if (action === 'confirm' && !window.confirm(
      'Confirm that this is the missing child? This closes the Case and sends the Drones back to patrol.'
    )) return;
    setBusy(true); setError(null);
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
    <div className="space-y-2">
      {pending ? (
        <div className="flex gap-2">
          <button
            className="flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-sm font-semibold text-white transition-all duration-150 hover:bg-green-800 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
            disabled={busy}
            onClick={() => decide('confirm')}
          >
            {busy ? (
              <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
              </svg>
            ) : (
              <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="2,6 5,9 10,3" />
              </svg>
            )}
            Confirm
          </button>
          <button
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-700 transition-all duration-150 hover:bg-slate-50 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
            disabled={busy}
            onClick={() => decide('dismiss')}
          >
            Dismiss
          </button>
        </div>
      ) : (
        <div className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${
          alert.status === 'confirmed'
            ? 'bg-green-50 text-green-700'
            : 'bg-slate-100 text-slate-500'
        }`}>
          {alert.status === 'confirmed' ? (
            <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="2,6 5,9 10,3" />
            </svg>
          ) : (
            <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M2 2l8 8M10 2l-8 8" strokeLinecap="round" />
            </svg>
          )}
          {alert.status === 'confirmed' ? 'Confirmed' : 'Dismissed'}
          {alert.decidedAt && (
            <span className="text-xs opacity-70">at {new Date(alert.decidedAt).toLocaleTimeString()}</span>
          )}
        </div>
      )}
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}
    </div>
  );
}
