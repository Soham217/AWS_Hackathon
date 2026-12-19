import { useEffect, useRef, useState } from 'react';
import type { ConfirmResponse, Delivery } from '../../../lib/types';

function deliveryText(d: Delivery): { text: string; tone: string } {
  if (d.status === 'sent') return { text: 'Sent', tone: 'text-green-700' };
  if (d.status === 'skipped') return { text: d.reason, tone: 'text-slate-600' };
  return { text: `Failed: ${d.error}`, tone: 'text-red-700' };
}

/** Plays the Hindi announcement from base64 mp3 audio. */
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
      <button className="rounded bg-blue-700 px-3 py-1 text-sm font-semibold text-white disabled:opacity-50" disabled={playing} onClick={play}>
        {playing ? 'Playing...' : 'Play announcement'}
      </button>
      {error && <p className="text-sm text-red-700">Could not play the audio: {error}</p>}
    </div>
  );
}

/** What happened after a Confirmation: each email channel, the Hindi announcement and the data deletion. */
export function ConfirmationResultCard({ result }: { result: ConfirmResponse }) {
  const { outcome } = result;
  const caseLabel = `Case ${result.caseId.slice(0, 8)}`;

  if (!outcome) {
    return (
      <div className="space-y-1 rounded border border-red-300 bg-red-50 p-3 text-sm">
        <p className="font-semibold">{caseLabel}: Confirmed. The follow-up actions did not run.</p>
        <p className="text-red-700">{result.outcomeError ?? 'No result was returned.'}</p>
      </div>
    );
  }

  const security = deliveryText(outcome.emails.security);
  const parent = deliveryText(outcome.emails.parent);
  const a = outcome.announcement;
  const d = outcome.deletion;
  const deletionFailures = (['s3', 'collection', 'sightings', 'matchAlerts', 'tombstone'] as const).flatMap((k) => {
    const step = d[k];
    return step.status === 'failed' ? [`${k}: ${step.error}`] : [];
  });

  return (
    <div className="space-y-2 rounded border border-green-300 bg-green-50 p-3 text-sm">
      <p className="font-semibold">{caseLabel}: Confirmed. The Drones return to patrol.</p>
      <ul className="space-y-1">
        <li>
          Security email: <span className={security.tone}>{security.text}</span>
        </li>
        <li>
          Parent email: <span className={parent.tone}>{parent.text}</span>
        </li>
        {outcome.confirmedFrame.status === 'failed' && <li className="text-red-700">The annotated frame could not be kept, so the emails have no frame link: {outcome.confirmedFrame.error}</li>}
      </ul>
      <div className="space-y-1">
        <p className="font-semibold">Hindi announcement</p>
        {a.status === 'ok' ? (
          <>
            <p lang="hi" className="rounded bg-white p-2 text-base">
              {a.text}
            </p>
            <AnnouncementPlayer audioBase64={a.audioBase64} mimeType={a.mimeType} />
          </>
        ) : (
          <p className="text-red-700">
            No announcement ({a.stage === 'compose' ? 'writing the Hindi text' : 'speech'} failed): {a.error}
          </p>
        )}
      </div>
      <p>
        Case data:{' '}
        {d.ok ? (
          <span className="text-green-700">deleted (photos, frames, face collection and records)</span>
        ) : (
          <span className="text-red-700">deletion incomplete: {deletionFailures.join('; ') || 'see server log'}</span>
        )}
      </p>
    </div>
  );
}
