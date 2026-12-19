import { useEffect, useRef, useState } from 'react';
import type { ConfirmResponse, Delivery } from '../../../lib/types';

function deliveryText(d: Delivery): { text: string; tone: string } {
  if (d.status === 'sent')    return { text: 'Sent',          tone: 'text-green-700' };
  if (d.status === 'skipped') return { text: d.reason,        tone: 'text-slate-500' };
  return                             { text: `Failed: ${d.error}`, tone: 'text-red-700' };
}

function AnnouncementPlayer({ audioBase64, mimeType }: { audioBase64: string; mimeType: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => audio.current?.pause(), []);

  async function play() {
    setError(null);
    try {
      audio.current?.pause();
      const el = new Audio(`data:${mimeType};base64,${audioBase64}`);
      audio.current = el;
      el.onended = () => setPlaying(false);
      setPlaying(true);
      await el.play();
    } catch (err) {
      setPlaying(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-1">
      <button
        className="flex items-center gap-2 rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white transition-all duration-150 hover:bg-blue-800 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
        disabled={playing}
        onClick={play}
      >
        {playing ? (
          <>
            <svg className="h-3.5 w-3.5 animate-pulse" viewBox="0 0 12 12" fill="currentColor">
              <rect x="2" y="2" width="3" height="8" rx="1" />
              <rect x="7" y="2" width="3" height="8" rx="1" />
            </svg>
            Playing…
          </>
        ) : (
          <>
            <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="currentColor">
              <path d="M3 2l7 4-7 4V2z" />
            </svg>
            Play announcement
          </>
        )}
      </button>
      {error && <p className="text-sm text-red-700">Could not play audio: {error}</p>}
    </div>
  );
}

export function ConfirmationResultCard({ result }: { result: ConfirmResponse }) {
  const { outcome } = result;
  const caseLabel = `Case ${result.caseId.slice(0, 8)}`;

  if (!outcome) {
    return (
      <div className="animate-slide-up space-y-1 rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
        <p className="font-semibold text-red-800">{caseLabel}: Confirmed. Follow-up actions did not run.</p>
        <p className="text-red-700">{result.outcomeError ?? 'No result was returned.'}</p>
      </div>
    );
  }

  const security = deliveryText(outcome.emails.security);
  const parent   = deliveryText(outcome.emails.parent);
  const a = outcome.announcement;
  const d = outcome.deletion;
  const deletionFailures = (['s3', 'collection', 'sightings', 'matchAlerts', 'tombstone'] as const).flatMap((k) => {
    const step = d[k];
    return step.status === 'failed' ? [`${k}: ${step.error}`] : [];
  });

  return (
    <div className="animate-scale-in space-y-3 rounded-xl border border-green-200 bg-green-50 p-4 text-sm shadow-sm">
      {/* Header */}
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-green-600 text-white">
          <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="2,6 5,9 10,3" />
          </svg>
        </div>
        <p className="font-semibold text-green-800">{caseLabel}: Confirmed. Drones returning to patrol.</p>
      </div>

      {/* Email status */}
      <div className="rounded-lg border border-green-200 bg-white/60 p-3">
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Email notifications</p>
        <ul className="space-y-1">
          <li>Security: <span className={security.tone}>{security.text}</span></li>
          <li>Parent:   <span className={parent.tone}>{parent.text}</span></li>
          {outcome.confirmedFrame.status === 'failed' && (
            <li className="text-red-700">Frame unavailable, emails have no frame link: {outcome.confirmedFrame.error}</li>
          )}
        </ul>
      </div>

      {/* Announcement */}
      <div className="space-y-2 rounded-lg border border-green-200 bg-white/60 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Hindi announcement</p>
        {a.status === 'ok' ? (
          <>
            <p lang="hi" className="rounded-md bg-white p-2.5 text-base leading-relaxed shadow-sm">
              {a.text}
            </p>
            <AnnouncementPlayer audioBase64={a.audioBase64} mimeType={a.mimeType} />
          </>
        ) : (
          <p className="text-red-700">
            No announcement ({a.stage === 'compose' ? 'writing Hindi text' : 'speech synthesis'} failed): {a.error}
          </p>
        )}
      </div>

      {/* Deletion */}
      <p className="text-xs text-slate-600">
        Case data:{' '}
        {d.ok ? (
          <span className="font-medium text-green-700">deleted (photos, frames, face collection, records)</span>
        ) : (
          <span className="font-medium text-red-700">
            deletion incomplete: {deletionFailures.join('; ') || 'see server log'}
          </span>
        )}
      </p>
    </div>
  );
}
