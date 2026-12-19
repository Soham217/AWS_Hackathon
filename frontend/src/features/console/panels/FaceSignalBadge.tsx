import type { MatchAlert } from '../../../lib/types';

/** Both raw signals, the final Match Score and whether the face signal counted (ADR 0003). */
export function FaceSignalBadge({ signals, matchScore }: { signals: MatchAlert['signals']; matchScore: number }) {
  const used = signals.faceUsed;
  return (
    <div className="space-y-1 rounded border bg-slate-50 p-2 text-sm" data-testid="face-signal-badge">
      <span
        className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${used ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700'}`}
      >
        {used ? 'Face signal used' : 'Description only (no usable face)'}
      </span>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-xs text-slate-500">Face similarity</dt>
          <dd className="font-semibold">{signals.faceSimilarity === null ? 'none' : `${Math.round(signals.faceSimilarity)}%`}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Description score</dt>
          <dd className="font-semibold">{Math.round(signals.descriptionScore)}%</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Match Score</dt>
          <dd className="font-semibold">{Math.round(matchScore)}</dd>
        </div>
      </dl>
    </div>
  );
}
