import type { MatchAlert } from '../../../lib/types';

/** Both raw signals, the final Match Score and whether the face signal counted (ADR 0003). */
export function FaceSignalBadge({ signals, matchScore }: { signals: MatchAlert['signals']; matchScore: number }) {
  const used = signals.faceUsed;
  return (
    <div className="space-y-2 rounded-xl border border-line bg-paper p-3" data-testid="face-signal-badge">
      <span
        className={`inline-block rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${used ? 'bg-mint-soft text-mint' : 'bg-paper-dim text-muted'}`}
      >
        {used ? 'Face signal used' : 'Description only (no usable face)'}
      </span>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wide text-muted">Face</dt>
          <dd className="font-display text-sm font-semibold text-ink">{signals.faceSimilarity === null ? 'none' : `${Math.round(signals.faceSimilarity)}%`}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wide text-muted">Description</dt>
          <dd className="font-display text-sm font-semibold text-ink">{Math.round(signals.descriptionScore)}%</dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wide text-muted">Match</dt>
          <dd className="font-display text-sm font-semibold text-mint">{Math.round(matchScore)}</dd>
        </div>
      </dl>
    </div>
  );
}
