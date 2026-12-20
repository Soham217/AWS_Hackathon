import { useEffect, useRef, useState } from 'react';
import { messages } from './i18n';
import type { Lang, MessageKey } from './i18n';
import { MAX_AUDIO_BYTES, MAX_RECORD_SECONDS, baseAudioType, pickMimeType, transcribeRecording, voiceFailureKind } from './voice';

type State = 'idle' | 'recording' | 'uploading' | 'transcribing' | 'review' | 'error';

interface Props {
  lang: Lang;
  /** Called with the transcript. The page puts it in the description box for the Parent to edit. */
  onTranscript: (text: string, language: 'en' | 'hi') => void;
}

const button = 'inline-flex select-none items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50';
const secondary = `${button} border border-line-strong bg-card text-ink shadow-sm hover:bg-paper`;
const recording = `${button} bg-danger text-white shadow-sm hover:bg-danger/90`;

function MicIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3M9 21h6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

/** Speak instead of typing. Records up to 60 s, uploads it, and hands the transcript back for review. Typing always still works. */
export function VoiceRecorder({ lang, onTranscript }: Props) {
  const t = messages[lang];
  const [state, setState] = useState<State>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<MessageKey | null>(null);
  const [detected, setDetected] = useState<'en' | 'hi' | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const cancelled = useRef({ aborted: false });

  useEffect(() => {
    // A fresh flag per mount: React StrictMode mounts, unmounts and mounts again in development,
    // and reusing the first mount's (aborted) flag would silently drop every recording.
    const flag = { aborted: false };
    cancelled.current = flag;
    return () => {
      flag.aborted = true;
      window.clearInterval(timer.current);
      stream.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  function fail(key: MessageKey) {
    setError(key);
    setState('error');
  }

  async function start() {
    setError(null);
    setDetected(null);
    const mime = typeof MediaRecorder === 'undefined' ? null : pickMimeType((m) => MediaRecorder.isTypeSupported(m));
    if (!navigator.mediaDevices?.getUserMedia || !mime) return fail('voiceUnsupported');
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = (err as { name?: string }).name;
      return fail(name === 'NotAllowedError' || name === 'SecurityError' ? 'voiceDenied' : 'voiceNoMic');
    }
    stream.current = media;
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(media, { mimeType: mime });
    recorder.current = rec;
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    rec.onstop = () => {
      window.clearInterval(timer.current);
      media.getTracks().forEach((tr) => tr.stop());
      stream.current = null;
      if (cancelled.current.aborted) return;
      const type = baseAudioType(rec.mimeType || mime) ?? baseAudioType(mime) ?? 'audio/webm';
      void send(new Blob(chunks, { type }));
    };
    rec.start();
    setSeconds(0);
    setState('recording');
    let elapsed = 0;
    timer.current = window.setInterval(() => {
      elapsed += 1;
      setSeconds(Math.min(elapsed, MAX_RECORD_SECONDS));
      if (elapsed >= MAX_RECORD_SECONDS && rec.state === 'recording') rec.stop();
    }, 1000);
  }

  function stop() {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }

  async function send(audio: Blob) {
    if (audio.size === 0) return fail('voiceFailed');
    if (audio.size > MAX_AUDIO_BYTES) return fail('voiceTooBig');
    setState('uploading');
    try {
      // The upload and the job start happen inside; the wait for the transcript is the "transcribing" part.
      const result = await transcribeRecording(audio, cancelled.current, () => setState('transcribing'));
      if (!result || cancelled.current.aborted) return;
      setDetected(result.language);
      onTranscript(result.text, result.language);
      setState('review');
    } catch (err) {
      const kind = voiceFailureKind(err);
      fail(kind === 'unavailable' ? 'voiceUnavailable' : kind === 'rateLimited' ? 'errRateLimited' : kind === 'network' ? 'errNetwork' : 'voiceFailed');
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-paper/60 p-4">
      <div className="flex flex-wrap items-center gap-2.5">
        {(state === 'idle' || state === 'error' || state === 'review') && (
          <button type="button" className={secondary} onClick={() => void start()}>
            <MicIcon />
            {state === 'review' ? t.voiceRedo : t.speak}
          </button>
        )}
        {state === 'recording' && (
          <button type="button" className={recording} onClick={stop}>
            <StopIcon />
            {t.voiceStop}
          </button>
        )}
        {state === 'recording' && (
          <span className="inline-flex items-center gap-2 text-sm tabular-nums text-ink-soft">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
            </span>
            {t.voiceRecording}: {seconds}/{MAX_RECORD_SECONDS}
          </span>
        )}
        {(state === 'uploading' || state === 'transcribing') && (
          <span className="inline-flex items-center gap-2 text-sm text-muted">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
            {state === 'uploading' ? t.voiceUploading : t.voiceTranscribing}
          </span>
        )}
      </div>
      <p role="status" aria-live="polite" className="text-[12.5px] leading-5 text-muted">
        {state === 'idle' && t.voiceHelp}
        {state === 'uploading' && t.voiceUploading}
        {state === 'transcribing' && t.voiceTranscribing}
        {state === 'review' && t.voiceReview}
      </p>
      {state === 'review' && detected && (
        <p className="text-[12.5px] text-muted">
          {t.voiceDetected}: <span className="rounded-full bg-blue-soft px-2.5 py-1 font-semibold text-blue">{detected === 'hi' ? t.langHindi : t.langEnglish}</span>
        </p>
      )}
      {state === 'error' && error && (
        <p role="alert" className="rounded-xl border border-amber/25 bg-amber-soft p-2.5 text-[12.5px] leading-5 text-amber">
          {t[error]}
        </p>
      )}
    </div>
  );
}
