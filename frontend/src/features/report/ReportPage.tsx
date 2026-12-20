import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PortfolioView } from '../../components/PortfolioView';
import { ShieldMark } from '../../components/Brand';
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

// ── Shared bits ────────────────────────────────────────────────────────────
function CheckIcon({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <polyline points="2,6 5,9 10,3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArrowRight({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 12h15M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AlertIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 3.5l9 16H3l9-16zM12 10v4.5M12 17.5h.01" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CameraIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 8h3l2-2.5h6L17 8h3v12H4z" strokeLinejoin="round" />
      <circle cx="12" cy="13.5" r="3.6" />
    </svg>
  );
}

function SendIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 3L10.5 13.5M21 3l-7 18-3.5-7.5L3 10l18-7z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShieldIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z" strokeLinejoin="round" />
      <path d="M9 11.5l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Stepper({ step, t }: { step: Step; t: Record<MessageKey, string> }) {
  const items = [
    { n: 1 as const, label: t.step1Short },
    { n: 2 as const, label: t.step2Short },
    { n: 3 as const, label: t.step3Short },
  ];
  const active = step === 'done' ? 4 : step;
  return (
    <div className="flex items-center">
      {items.map((item, i) => {
        const done = active > item.n;
        const current = active === item.n;
        return (
          <div key={item.n} className="flex flex-1 items-center gap-1.5 last:flex-none sm:gap-2">
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold transition-all duration-200 ${
                done ? 'bg-ink text-white' : current ? 'bg-accent text-white ring-4 ring-accent/15' : 'bg-paper-dim text-muted'
              }`}
            >
              {done ? <CheckIcon /> : item.n}
            </span>
            <span className={`truncate text-[11px] font-semibold sm:text-xs ${current ? 'text-ink' : done ? 'text-ink-soft' : 'text-muted'}`}>
              {item.label}
            </span>
            {i < items.length - 1 && <span className={`mx-1 h-px flex-1 rounded sm:mx-2 ${done ? 'bg-ink/60' : 'bg-line'}`} />}
          </div>
        );
      })}
    </div>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="animate-slide-up flex items-start gap-2.5 rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] leading-5 text-danger"
    >
      <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
  const [copied, setCopied] = useState(false);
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

  async function copyReference() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.caseId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked; the reference is still on screen.
    }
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
    <div lang={lang} className="min-h-screen bg-paper text-ink">
      {/* ── Top bar ── */}
      <header className="sticky top-0 z-30 border-b border-line/80 bg-paper/85 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white shadow-sm">
              <ShieldMark className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-display text-[15px] font-semibold leading-none tracking-tight">SafeHaven Aerial</span>
              <span className="mt-1 block text-[9px] font-bold uppercase tracking-[0.2em] text-muted">Parent intake</span>
            </span>
          </div>
          <div
            role="group"
            aria-label={messages.en.language + ' / ' + messages.hi.language}
            className="flex shrink-0 rounded-full border border-line bg-card p-0.5 shadow-sm"
          >
            {(['en', 'hi'] as const).map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={lang === l}
                onClick={() => setLang(l)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all duration-150 ${
                  lang === l ? 'bg-ink text-white shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                {l === 'en' ? 'English' : 'हिन्दी'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-7 sm:px-6 sm:pt-10">
        {/* ── Intro ── */}
        <section>
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-mint opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-mint" />
            </span>
            <span className="sh-eyebrow">Response team online</span>
          </div>
          <h1 className="mt-3 max-w-xl font-display text-[30px] font-bold leading-[1.08] tracking-tight sm:text-[38px]">
            {step === 'done' ? t.confirmTitle : t.pageTitle}
          </h1>
          <p className="mt-2.5 max-w-xl text-[14px] leading-6 text-muted sm:text-[15px]">
            {step === 'done' ? t.confirmBody : t.pageSubtitle}
          </p>
        </section>

        {step !== 'done' && (
          <div className="mt-7">
            <Stepper step={step} t={t} />
          </div>
        )}

        {/* ── Card ── */}
        <section className="mt-5 rounded-[26px] border border-line bg-card p-5 shadow-card sm:p-7">
          {step !== 'done' && (
            <h2
              ref={heading}
              tabIndex={-1}
              className="mb-5 font-display text-[20px] font-semibold tracking-tight outline-none sm:text-[22px]"
            >
              {stepTitles[step].includes(':') ? stepTitles[step].slice(stepTitles[step].indexOf(':') + 1).trim() : stepTitles[step]}
            </h2>
          )}

          {error && <div className="mb-4"><ErrorBanner message={t[error]} /></div>}

          {/* ── Step 1: Describe ── */}
          {step === 1 && (
            <form onSubmit={readDescription} className="animate-slide-up space-y-5">
              <div>
                <div className="flex items-end justify-between gap-2">
                  <label htmlFor="description" className="sh-label">{t.descriptionLabel}</label>
                  <span className="text-[11px] tabular-nums text-muted">{description.length} / {MAX_DESCRIPTION}</span>
                </div>
                <textarea
                  id="description"
                  className="sh-input h-44 resize-none leading-6"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t.descriptionPlaceholder}
                  maxLength={MAX_DESCRIPTION}
                  required
                />
                <p className="mt-1.5 text-[12px] leading-5 text-muted">{t.step1Help}</p>
              </div>
              <VoiceRecorder
                lang={lang}
                onTranscript={(text, language) => {
                  setDescription((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text).slice(0, MAX_DESCRIPTION));
                  setSpokenLang(language);
                }}
              />
              <div className="flex justify-end border-t border-line pt-5">
                <button type="submit" disabled={busy} className="sh-btn-primary w-full sm:w-auto sm:min-w-36">
                  {busy && <Spinner />}
                  {busy ? t.reading : t.next}
                  {!busy && <ArrowRight />}
                </button>
              </div>
            </form>
          )}

          {/* ── Step 2: Review ── */}
          {step === 2 && draft && (
            <form onSubmit={reviewDone} className="animate-slide-up space-y-5">
              <p className="text-[13px] leading-6 text-muted">{t.step2Help}</p>
              <PortfolioEditor lang={lang} draft={draft} onChange={setDraft} />
              <div className="flex flex-col-reverse gap-2 border-t border-line pt-5 sm:flex-row sm:justify-between">
                <button type="button" className="sh-btn-secondary w-full sm:w-auto" onClick={() => setStep(1)}>{t.back}</button>
                <button type="submit" className="sh-btn-primary w-full sm:w-auto sm:min-w-36">
                  {t.next}
                  <ArrowRight />
                </button>
              </div>
            </form>
          )}

          {/* ── Step 3: Photos, email, location, submit ── */}
          {step === 3 && (
            <form onSubmit={submit} className="animate-slide-up space-y-6">
              {/* Photos */}
              <div>
                <div className="flex items-end justify-between gap-2">
                  <label htmlFor="photos" className="sh-label">{t.photosLabel}</label>
                  <span className="text-[11px] tabular-nums text-muted">{photos.length} / {MAX_PHOTOS}</span>
                </div>
                <label
                  htmlFor="photos"
                  className="mt-2 flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-paper px-4 py-4 transition-colors hover:border-accent/40 hover:bg-accent-soft/40"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-card text-muted shadow-sm">
                    <CameraIcon />
                  </span>
                  <span className="min-w-0 flex-1 text-[13px] leading-5 text-muted">{t.photosHelp}</span>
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
                  <ul className="mt-3 flex flex-wrap gap-2.5">
                    {photos.map((p, i) => (
                      <li key={p.previewUrl} className="animate-scale-in group relative">
                        <img src={p.previewUrl} alt="" className="h-24 w-24 rounded-xl border border-line object-cover shadow-sm" />
                        <button
                          type="button"
                          aria-label={t.photoRemove}
                          onClick={() => removePhoto(i)}
                          className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white shadow-md transition-opacity hover:bg-danger"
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
                <label htmlFor="email" className="sh-label">{t.emailLabel}</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  className="sh-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
                <p className="mt-1.5 text-[12px] leading-5 text-muted">{t.emailHelp}</p>
              </div>

              {/* Zone */}
              <div>
                <label htmlFor="zone" className="sh-label">{t.zoneLabel}</label>
                <select
                  id="zone"
                  className="sh-input appearance-none bg-[length:16px] bg-[right_14px_center] bg-no-repeat pr-10"
                  style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%236E766F' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 6l5 5 5-5'/%3E%3C/svg%3E\")" }}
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
                  <p id="map-label" className="sh-label">{t.mapLabel}</p>
                  <div role="group" aria-labelledby="map-label" className="overflow-hidden rounded-2xl border border-line shadow-sm">
                    <LastSeenMap center={zone.center} point={point} onPick={setPoint} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] text-muted">{t.mapHelp}</p>
                    <button type="button" className="sh-btn-ghost !px-2.5 !py-1.5 text-xs" onClick={() => setPoint(zone.center)}>
                      {t.useZoneCentre}
                    </button>
                  </div>
                </div>
              )}

              {/* Privacy */}
              <div className="flex items-start gap-2.5 rounded-2xl bg-mint-soft/70 px-3.5 py-3 text-[12px] leading-5 text-ink-soft">
                <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-mint" />
                <span>{t.privacyNotice}</span>
              </div>

              <div className="flex flex-col-reverse gap-2 border-t border-line pt-5 sm:flex-row sm:justify-between">
                <button type="button" className="sh-btn-secondary w-full sm:w-auto" onClick={() => setStep(2)}>{t.back}</button>
                <button type="submit" disabled={busy} className="sh-btn-accent w-full sm:w-auto sm:min-w-40">
                  {busy ? <Spinner /> : <SendIcon />}
                  {busy ? t.sending : t.submit}
                </button>
              </div>
            </form>
          )}

          {/* ── Done ── */}
          {step === 'done' && created && (
            <div className="animate-scale-in space-y-5">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-mint-soft">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-mint text-white shadow-sm">
                    <CheckIcon className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-4 inline-flex items-center gap-1.5 text-[12px] font-medium text-mint">
                  <span className="h-1.5 w-1.5 rounded-full bg-mint" />
                  {t.confirmKeepOpen}
                </p>
              </div>

              <div className="flex items-center gap-3 rounded-2xl border border-line bg-paper px-3.5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="sh-eyebrow">{t.confirmReference}</p>
                  <p className="mt-0.5 break-all font-mono text-[12px] text-ink">{created.caseId}</p>
                </div>
                <button type="button" onClick={() => void copyReference()} className="sh-btn-secondary shrink-0 !px-3 !py-1.5 text-xs">
                  {copied ? t.copied : 'Copy'}
                </button>
              </div>

              {photosFailed && (
                <p role="alert" className="animate-slide-up rounded-xl border border-amber/25 bg-amber-soft px-3.5 py-2.5 text-[13px] leading-5 text-amber">
                  {t.photosFailed}
                </p>
              )}

              <div>
                <h3 className="mb-2 text-[13px] font-semibold text-ink">{t.confirmUnderstood}</h3>
                <PortfolioView portfolio={created.portfolio} />
              </div>
            </div>
          )}
        </section>

        {step !== 'done' && step !== 3 && (
          <p className="mx-auto mt-5 max-w-xl text-center text-[11.5px] leading-5 text-muted">{t.privacyNotice}</p>
        )}
      </main>
    </div>
  );
}
