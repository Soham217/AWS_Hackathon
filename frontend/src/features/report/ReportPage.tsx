import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PortfolioView } from '../../components/PortfolioView';
import { LastSeenMap } from './LastSeenMap';
import { PortfolioEditor, fromDraft, toDraft } from './PortfolioEditor';
import { VoiceRecorder } from './VoiceRecorder';
import type { PortfolioDraft } from './PortfolioEditor';
import { detectLanguage, messages } from './i18n';
import type { Lang, MessageKey } from './i18n';
import { PhotoError, cleanPhoto } from './photos';
import { MAX_PHOTOS, extractPortfolio, failureKind, fetchZones, submitCase, uploadPhotos } from './reportApi';
import type { CreatedReport, LatLng, Zone } from './reportApi';

type Step = 1 | 2 | 3 | 'done';
interface Photo { blob: Blob; previewUrl: string }

const MAX_DESCRIPTION = 2000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// ── Design tokens ──────────────────────────────────────────────────────────
const btn   = 'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 select-none';
const primary   = `${btn} bg-blue-600 text-white shadow-sm hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1`;
const inputCls  = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm transition-shadow duration-150 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 placeholder:text-slate-400';

// Step indicator dot
function StepDot({ n, active, done }: { n: number; active: boolean; done: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition-all duration-200 ${
          done   ? 'bg-blue-600 text-white' :
          active ? 'bg-blue-600 text-white ring-4 ring-blue-100' :
                   'bg-slate-100 text-slate-400'
        }`}
      >
        {done ? (
          // checkmark
          <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="2,6 5,9 10,3" />
          </svg>
        ) : n}
      </div>
    </div>
  );
}

function StepBar({ step }: { step: Step }) {
  if (step === 'done') return null;
  const s = step as number;
  return (
    <div className="flex items-center gap-2">
      {[1, 2, 3].map((n) => (
        <div key={n} className="flex items-center gap-2">
          <StepDot n={n} active={s === n} done={s > n} />
          {n < 3 && (
            <div className={`h-px w-8 transition-all duration-300 ${s > n ? 'bg-blue-500' : 'bg-slate-200'}`} />
          )}
        </div>
      ))}
    </div>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="animate-slide-up rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
    >
      {message}
    </p>
  );
}

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  );
}

export function ReportPage() {
  const [lang, setLang] = useState<Lang>(() => detectLanguage(navigator.language));
  const t = messages[lang];
  const [params] = useSearchParams();
  const zoneParam = params.get('zone');

  const [step, setStep] = useState<Step>(1);
  const [description, setDescription] = useState('');
  const [spokenLang, setSpokenLang] = useState<Lang | null>(null);
  const [draft, setDraft] = useState<PortfolioDraft | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneId, setZoneId] = useState('');
  const [point, setPoint] = useState<LatLng | null>(null);
  const [email, setEmail] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [created, setCreated] = useState<CreatedReport | null>(null);
  const [photosFailed, setPhotosFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    fetchZones()
      .then((list) => {
        setZones(list);
        const fromQr = list.find((z) => z.id === zoneParam);
        if (fromQr) { setZoneId(fromQr.id); setPoint(fromQr.center); }
      })
      .catch(() => setError('errZonesFailed'));
  }, [zoneParam]);

  useEffect(() => heading.current?.focus(), [step]);

  const zone = zones.find((z) => z.id === zoneId);

  function chooseZone(id: string) {
    setZoneId(id);
    setPoint(zones.find((z) => z.id === id)?.center ?? null);
  }

  async function readDescription(e: FormEvent) {
    e.preventDefault();
    const text = description.trim();
    if (!text) return setError('errDescriptionRequired');
    if (text.length > MAX_DESCRIPTION) return setError('errDescriptionTooLong');
    setBusy(true); setError(null);
    try {
      setDraft(toDraft(await extractPortfolio(text, spokenLang ?? lang)));
      setStep(2);
    } catch (err) {
      const kind = failureKind(err);
      setError(kind === 'network' ? 'errNetwork' : kind === 'rateLimited' ? 'errRateLimited' : 'errExtractFailed');
    } finally { setBusy(false); }
  }

  function reviewDone(e: FormEvent) {
    e.preventDefault();
    const r = draft ? fromDraft(draft) : null;
    if (!r || 'error' in r) return setError(r?.error ?? 'errExtractFailed');
    setError(null); setStep(3);
  }

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    setError(null);
    for (const file of Array.from(files)) {
      if (photos.length >= MAX_PHOTOS) return setError('errPhotoCount');
      try {
        const blob = await cleanPhoto(file);
        setPhotos((prev) => prev.length >= MAX_PHOTOS ? prev : [...prev, { blob, previewUrl: URL.createObjectURL(blob) }]);
      } catch (err) {
        const problem = err instanceof PhotoError ? err.problem : 'read';
        setError(problem === 'type' ? 'errPhotoType' : problem === 'size' ? 'errPhotoSize' : 'errPhotoRead');
      }
    }
  }

  function removePhoto(i: number) {
    URL.revokeObjectURL(photos[i].previewUrl);
    setPhotos(photos.filter((_, j) => j !== i));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = draft ? fromDraft(draft) : null;
    if (!r || 'error' in r) return setError(r?.error ?? 'errSubmitFailed');
    const parentEmail = email.trim();
    if (parentEmail && !EMAIL.test(parentEmail)) return setError('errEmailInvalid');
    setBusy(true); setError(null);
    try {
      const res = await submitCase({
        portfolio: r.portfolio,
        ...(zone && point ? { zone: zone.id, lastSeen: point } : {}),
        ...(parentEmail ? { parentEmail } : {}),
      });
      setCreated(res);
      if (photos.length > 0) {
        try { await uploadPhotos(res, photos.map((p) => p.blob)); }
        catch { setPhotosFailed(true); }
      }
      setStep('done');
    } catch (err) {
      const kind = failureKind(err);
      setError(kind === 'network' ? 'errNetwork' : kind === 'rateLimited' ? 'errRateLimited' : 'errSubmitFailed');
    } finally { setBusy(false); }
  }

  const stepTitles: Record<Step, string> = {
    1: t.step1Title, 2: t.step2Title, 3: t.step3Title, done: t.confirmTitle,
  };

  return (
    <main lang={lang} className="mx-auto max-w-xl space-y-5 px-4 py-6">
      {/* ── Header ── */}
      <header className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Milap</h1>
          <p className="text-sm text-slate-500">{t.pageTitle}</p>
        </div>
        <div
          role="group"
          aria-label={messages.en.language + ' / ' + messages.hi.language}
          className="flex shrink-0 gap-1"
        >
          {(['en', 'hi'] as const).map((l) => (
            <button
              key={l} type="button" lang={l}
              aria-pressed={lang === l}
              onClick={() => setLang(l)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-all duration-150 ${
                lang === l
                  ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {l === 'en' ? 'English' : 'हिन्दी'}
            </button>
          ))}
        </div>
      </header>

      {/* ── Step bar (only during active steps) ── */}
      {step !== 'done' && (
        <div className="flex items-center gap-3">
          <StepBar step={step} />
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-base font-semibold text-slate-700 outline-none"
          >
            {stepTitles[step]}
          </h2>
        </div>
      )}

      {/* ── Error ── */}
      {error && <ErrorBanner message={t[error]} />}

      {/* ── Step 1: Describe ── */}
      {step === 1 && (
        <form onSubmit={readDescription} className="animate-slide-up space-y-4">
          <p className="text-sm text-slate-500">{t.step1Help}</p>
          <div>
            <label htmlFor="description" className="text-sm font-medium text-slate-700">
              {t.descriptionLabel}
            </label>
            <textarea
              id="description"
              className={`${inputCls} h-40 resize-none`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={MAX_DESCRIPTION}
              required
            />
            <p className="mt-1 text-right text-xs text-slate-400">
              {description.length} / {MAX_DESCRIPTION}
            </p>
          </div>
          <VoiceRecorder
            lang={lang}
            onTranscript={(text, language) => {
              setDescription((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text).slice(0, MAX_DESCRIPTION));
              setSpokenLang(language);
            }}
          />
          <div>
            <button type="submit" disabled={busy} className={primary}>
              {busy && <Spinner />}
              {busy ? t.reading : t.next}
            </button>
          </div>
        </form>
      )}

      {/* ── Step 2: Review ── */}
      {step === 2 && draft && (
        <form onSubmit={reviewDone} className="animate-slide-up space-y-4">
          <p className="text-sm text-slate-500">{t.step2Help}</p>
          <PortfolioEditor lang={lang} draft={draft} onChange={setDraft} />
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep(1)}>{t.back}</button>
            <button type="submit" className={primary}>{t.next}</button>
          </div>
        </form>
      )}

      {/* ── Step 3: Photos + Location + Submit ── */}
      {step === 3 && (
        <form onSubmit={submit} className="animate-slide-up space-y-5">

          {/* Photos */}
          <div>
            <label htmlFor="photos" className="text-sm font-medium text-slate-700">
              {t.photosLabel}
            </label>
            <label
              htmlFor="photos"
              className="mt-2 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50 py-5 text-sm text-slate-500 transition-colors hover:border-blue-300 hover:bg-blue-50"
            >
              <svg className="h-6 w-6 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0 3 3m-3-3-3 3M6.75 19.5a4.5 4.5 0 0 1-1.632-8.983 5.25 5.25 0 0 1 10.233-2.33 3 3 0 0 1 3.758 3.848A3.752 3.752 0 0 1 18 19.5H6.75Z" />
              </svg>
              <span>{t.photosHelp}</span>
              <input
                id="photos"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }}
              />
            </label>
            {photos.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {photos.map((p, i) => (
                  <li key={p.previewUrl} className="animate-scale-in group relative w-24">
                    <img src={p.previewUrl} alt="" className="h-24 w-24 rounded-lg border border-slate-200 object-cover shadow-sm" />
                    <button
                      type="button"
                      onClick={() => removePhoto(i)}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-700 text-white opacity-0 shadow transition-opacity group-hover:opacity-100"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M2 2l8 8M10 2l-8 8" strokeLinecap="round" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Email */}
          <div>
            <label htmlFor="email" className="text-sm font-medium text-slate-700">
              {t.emailLabel}
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {/* Zone */}
          <div>
            <label htmlFor="zone" className="text-sm font-medium text-slate-700">
              {t.zoneLabel}
            </label>
            <select
              id="zone"
              className={inputCls}
              value={zoneId}
              onChange={(e) => chooseZone(e.target.value)}
            >
              <option value="">{t.zoneUnknown}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>{z.label[lang]}</option>
              ))}
            </select>
          </div>

          {/* Map */}
          {zone && point && (
            <div className="animate-fade-in space-y-2">
              <p id="map-label" className="text-sm font-medium text-slate-700">{t.mapLabel}</p>
              <div role="group" aria-labelledby="map-label" className="overflow-hidden rounded-xl border border-slate-200 shadow-sm">
                <LastSeenMap center={zone.center} point={point} onPick={setPoint} />
              </div>
              <p className="text-xs text-slate-400">{t.mapHelp}</p>
              <button type="button" className={secondary} onClick={() => setPoint(zone.center)}>
                {t.useZoneCentre}
              </button>
            </div>
          )}

          {/* Privacy */}
          <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-500 leading-relaxed">
            {t.privacyNotice}
          </p>

          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep(2)}>{t.back}</button>
            <button type="submit" disabled={busy} className={primary}>
              {busy && <Spinner />}
              {busy ? t.sending : t.submit}
            </button>
          </div>
        </form>
      )}

      {/* ── Done ── */}
      {step === 'done' && created && (
        <section className="animate-scale-in space-y-4 rounded-xl border border-green-200 bg-green-50 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-600 text-white">
              <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="2,6 5,9 10,3" />
              </svg>
            </div>
            <div>
              <p className="font-semibold text-green-800">{t.confirmBody}</p>
              <p className="mt-0.5 text-xs text-slate-500">{t.confirmReference}: {created.caseId}</p>
            </div>
          </div>

          {photosFailed && (
            <p role="alert" className="animate-slide-up rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {t.photosFailed}
            </p>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-green-800">{t.confirmUnderstood}</h3>
            <PortfolioView portfolio={created.portfolio} />
          </div>
        </section>
      )}

      {step !== 3 && step !== 'done' && (
        <p className="text-xs text-slate-400">{t.privacyNotice}</p>
      )}
    </main>
  );
}
