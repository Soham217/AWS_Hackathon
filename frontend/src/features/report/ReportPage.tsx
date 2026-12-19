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
interface Photo {
  blob: Blob;
  previewUrl: string;
}

const MAX_DESCRIPTION = 2000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const button = 'rounded px-4 py-3 text-base disabled:opacity-50';
const primary = `${button} bg-blue-600 text-white`;
const secondary = `${button} border border-slate-300 bg-white`;
const inputClass = 'mt-1 w-full rounded border border-slate-300 p-2';

/** Parent page: describe the child, review the Portfolio, add photos and the last seen point, then submit the Case. */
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
        if (fromQr) {
          setZoneId(fromQr.id);
          setPoint(fromQr.center);
        }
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
    setBusy(true);
    setError(null);
    try {
      setDraft(toDraft(await extractPortfolio(text, spokenLang ?? lang)));
      setStep(2);
    } catch (err) {
      const kind = failureKind(err);
      setError(kind === 'network' ? 'errNetwork' : kind === 'rateLimited' ? 'errRateLimited' : 'errExtractFailed');
    } finally {
      setBusy(false);
    }
  }

  function reviewDone(e: FormEvent) {
    e.preventDefault();
    const r = draft ? fromDraft(draft) : null;
    if (!r || 'error' in r) return setError(r?.error ?? 'errExtractFailed');
    setError(null);
    setStep(3);
  }

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    setError(null);
    for (const file of Array.from(files)) {
      if (photos.length >= MAX_PHOTOS) return setError('errPhotoCount');
      try {
        const blob = await cleanPhoto(file);
        setPhotos((prev) => (prev.length >= MAX_PHOTOS ? prev : [...prev, { blob, previewUrl: URL.createObjectURL(blob) }]));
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
    setBusy(true);
    setError(null);
    try {
      const res = await submitCase({
        portfolio: r.portfolio,
        ...(zone && point ? { zone: zone.id, lastSeen: point } : {}),
        ...(parentEmail ? { parentEmail } : {}),
      });
      setCreated(res);
      if (photos.length > 0) {
        try {
          await uploadPhotos(res, photos.map((p) => p.blob));
        } catch {
          setPhotosFailed(true);
        }
      }
      setStep('done');
    } catch (err) {
      const kind = failureKind(err);
      setError(kind === 'network' ? 'errNetwork' : kind === 'rateLimited' ? 'errRateLimited' : 'errSubmitFailed');
    } finally {
      setBusy(false);
    }
  }

  const title = step === 1 ? t.step1Title : step === 2 ? t.step2Title : step === 3 ? t.step3Title : t.confirmTitle;

  return (
    <main lang={lang} className="mx-auto max-w-xl space-y-4 p-4">
      <header className="flex items-start justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t.pageTitle}</h1>
        <div role="group" aria-label={messages.en.language + ' / ' + messages.hi.language} className="flex shrink-0 gap-1">
          {(['en', 'hi'] as const).map((l) => (
            <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={`rounded border px-3 py-2 text-sm ${lang === l ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white'}`}>
              {l === 'en' ? 'English' : 'हिन्दी'}
            </button>
          ))}
        </div>
      </header>

      <h2 ref={heading} tabIndex={-1} className="text-lg font-medium outline-none">
        {title}
      </h2>
      {error && (
        <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">
          {t[error]}
        </p>
      )}

      {step === 1 && (
        <form onSubmit={readDescription} className="space-y-3">
          <p className="text-sm text-slate-600">{t.step1Help}</p>
          <div>
            <label htmlFor="description" className="text-sm text-slate-700">
              {t.descriptionLabel}
            </label>
            <textarea id="description" className={`${inputClass} h-40`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={MAX_DESCRIPTION} required />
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
              {busy ? t.reading : t.next}
            </button>
          </div>
        </form>
      )}

      {step === 2 && draft && (
        <form onSubmit={reviewDone} className="space-y-4">
          <p className="text-sm text-slate-600">{t.step2Help}</p>
          <PortfolioEditor lang={lang} draft={draft} onChange={setDraft} />
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep(1)}>
              {t.back}
            </button>
            <button type="submit" className={primary}>
              {t.next}
            </button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="photos" className="text-sm text-slate-700">
              {t.photosLabel}
            </label>
            <input id="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple className={inputClass} onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }} />
            <p className="mt-1 text-xs text-slate-500">{t.photosHelp}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <li key={p.previewUrl} className="w-24 space-y-1">
                  <img src={p.previewUrl} alt="" className="h-24 w-24 rounded object-cover" />
                  <button type="button" className="w-full rounded border border-slate-300 px-1 py-1 text-xs" onClick={() => removePhoto(i)}>
                    {t.photoRemove}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <label htmlFor="email" className="text-sm text-slate-700">
              {t.emailLabel}
            </label>
            <input id="email" type="email" autoComplete="email" maxLength={254} className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="zone" className="text-sm text-slate-700">
              {t.zoneLabel}
            </label>
            <select id="zone" className={inputClass} value={zoneId} onChange={(e) => chooseZone(e.target.value)}>
              <option value="">{t.zoneUnknown}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label[lang]}
                </option>
              ))}
            </select>
          </div>
          {zone && point && (
            <div className="space-y-2">
              <p id="map-label" className="text-sm text-slate-700">
                {t.mapLabel}
              </p>
              <div role="group" aria-labelledby="map-label">
                <LastSeenMap center={zone.center} point={point} onPick={setPoint} />
              </div>
              <p className="text-xs text-slate-500">{t.mapHelp}</p>
              <button type="button" className={secondary} onClick={() => setPoint(zone.center)}>
                {t.useZoneCentre}
              </button>
            </div>
          )}
          <p className="rounded bg-slate-100 p-2 text-sm text-slate-700">{t.privacyNotice}</p>
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep(2)}>
              {t.back}
            </button>
            <button type="submit" disabled={busy} className={primary}>
              {busy ? t.sending : t.submit}
            </button>
          </div>
        </form>
      )}

      {step === 'done' && created && (
        <section className="space-y-3 rounded border border-green-300 bg-green-50 p-4">
          <p className="font-medium text-green-800">{t.confirmBody}</p>
          {photosFailed && (
            <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-800">
              {t.photosFailed}
            </p>
          )}
          <p className="text-xs text-slate-500">
            {t.confirmReference}: {created.caseId}
          </p>
          <h3 className="font-medium">{t.confirmUnderstood}</h3>
          <PortfolioView portfolio={created.portfolio} />
        </section>
      )}

      {step !== 3 && <p className="text-xs text-slate-500">{t.privacyNotice}</p>}
    </main>
  );
}
