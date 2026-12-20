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

const button = 'rounded px-4 py-3 text-base disabled:opacity-50';
const secondary = `${button} border border-slate-300 bg-white`;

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
    <div className="space-y-2 rounded border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {(state === 'idle' || state === 'error' || state === 'review') && (
          <button type="button" className={secondary} onClick={() => void start()}>
            {state === 'review' ? t.voiceRedo : t.speak}
          </button>
        )}
        {state === 'recording' && (
          <button type="button" className={`${button} bg-red-600 text-white`} onClick={stop}>
            {t.voiceStop}
          </button>
        )}
        {state === 'recording' && (
          <span className="text-sm tabular-nums text-slate-700">
            {t.voiceRecording}: {seconds}/{MAX_RECORD_SECONDS}
          </span>
        )}
      </div>
      <p role="status" aria-live="polite" className="text-sm text-slate-600">
        {state === 'idle' && t.voiceHelp}
        {state === 'uploading' && t.voiceUploading}
        {state === 'transcribing' && t.voiceTranscribing}
        {state === 'review' && t.voiceReview}
      </p>
      {state === 'review' && detected && (
        <p className="text-sm">
          {t.voiceDetected}: <span className="rounded bg-blue-100 px-2 py-1 text-blue-800">{detected === 'hi' ? t.langHindi : t.langEnglish}</span>
        </p>
      )}
      {state === 'error' && error && (
        <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-800">
          {t[error]}
        </p>
      )}
    </div>
  );
}
