import type { Portfolio } from '../../lib/types';
import type { Lang, MessageKey } from './i18n';
import { messages } from './i18n';

const MAX_FIELD = 200;

/** Editable form state: every field is text so inputs stay controlled. Empty text means "not given" (null). */
export interface PortfolioDraft {
  originalText: string;
  language: Lang;
  clothing: { item: string; colour: string }[];
  jacketColour: string;
  backpack: 'unknown' | 'yes' | 'no';
  backpackColour: string;
  heightCue: string;
  approximateAge: string;
  hair: string;
  otherDetails: string;
}

export function toDraft(p: Portfolio): PortfolioDraft {
  return {
    originalText: p.originalText,
    language: p.language,
    clothing: p.clothing.map((c) => ({ item: c.item, colour: c.colour ?? '' })),
    jacketColour: p.jacketColour ?? '',
    backpack: p.backpack.present === null ? 'unknown' : p.backpack.present ? 'yes' : 'no',
    backpackColour: p.backpack.colour ?? '',
    heightCue: p.heightCue ?? '',
    approximateAge: p.approximateAge ?? '',
    hair: p.hair ?? '',
    otherDetails: p.otherDetails.join('\n'),
  };
}

const orNull = (s: string) => (s.trim() === '' ? null : s.trim());

/** Returns the Portfolio to submit, or the message key of the first problem. */
export function fromDraft(d: PortfolioDraft): { portfolio: Portfolio } | { error: MessageKey } {
  const clothing = d.clothing.filter((c) => c.item.trim() !== '' || c.colour.trim() !== '');
  if (clothing.some((c) => c.item.trim() === '')) return { error: 'errClothingItem' };
  const otherDetails = d.otherDetails.split('\n').map((s) => s.trim()).filter(Boolean);
  const texts = [d.jacketColour, d.backpackColour, d.heightCue, d.approximateAge, d.hair, ...otherDetails, ...clothing.flatMap((c) => [c.item, c.colour])];
  if (texts.some((t) => t.trim().length > MAX_FIELD)) return { error: 'errFieldTooLong' };
  return {
    portfolio: {
      originalText: d.originalText,
      language: d.language,
      clothing: clothing.map((c) => ({ item: c.item.trim(), colour: orNull(c.colour) })),
      jacketColour: orNull(d.jacketColour),
      backpack: { present: d.backpack === 'unknown' ? null : d.backpack === 'yes', colour: orNull(d.backpackColour) },
      heightCue: orNull(d.heightCue),
      approximateAge: orNull(d.approximateAge),
      hair: orNull(d.hair),
      otherDetails,
    },
  };
}

const input = 'mt-1 w-full rounded border border-slate-300 p-2';

function Field({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm text-slate-700">
        {label}
      </label>
      <input id={id} className={input} value={value} maxLength={MAX_FIELD} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Step 2: the Parent reviews and corrects the extracted Portfolio. */
export function PortfolioEditor({ lang, draft, onChange }: { lang: Lang; draft: PortfolioDraft; onChange: (d: PortfolioDraft) => void }) {
  const t = messages[lang];
  const set = (patch: Partial<PortfolioDraft>) => onChange({ ...draft, ...patch });
  const setRow = (i: number, patch: Partial<{ item: string; colour: string }>) =>
    set({ clothing: draft.clothing.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">{t.clothing}</legend>
        {draft.clothing.map((c, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-32">
              <label htmlFor={`cl-item-${i}`} className="text-sm text-slate-700">
                {t.clothingItem}
              </label>
              <input id={`cl-item-${i}`} className={input} value={c.item} maxLength={MAX_FIELD} onChange={(e) => setRow(i, { item: e.target.value })} />
            </div>
            <div className="min-w-0 flex-1 basis-24">
              <label htmlFor={`cl-colour-${i}`} className="text-sm text-slate-700">
                {t.clothingColour}
              </label>
              <input id={`cl-colour-${i}`} className={input} value={c.colour} maxLength={MAX_FIELD} onChange={(e) => setRow(i, { colour: e.target.value })} />
            </div>
            <button type="button" className="rounded border border-slate-300 px-3 py-2 text-sm" onClick={() => set({ clothing: draft.clothing.filter((_, j) => j !== i) })}>
              {t.removeClothing}
            </button>
          </div>
        ))}
        <button type="button" className="rounded border border-slate-300 px-3 py-2 text-sm" onClick={() => set({ clothing: [...draft.clothing, { item: '', colour: '' }] })}>
          {t.addClothing}
        </button>
      </fieldset>
      <Field id="p-jacket" label={t.jacketColour} value={draft.jacketColour} onChange={(v) => set({ jacketColour: v })} />
      <div>
        <label htmlFor="p-backpack" className="text-sm text-slate-700">
          {t.backpack}
        </label>
        <select id="p-backpack" className={input} value={draft.backpack} onChange={(e) => set({ backpack: e.target.value as PortfolioDraft['backpack'] })}>
          <option value="unknown">{t.backpackUnknown}</option>
          <option value="yes">{t.backpackYes}</option>
          <option value="no">{t.backpackNo}</option>
        </select>
      </div>
      {draft.backpack === 'yes' && <Field id="p-backpack-colour" label={t.backpackColour} value={draft.backpackColour} onChange={(v) => set({ backpackColour: v })} />}
      <Field id="p-height" label={t.height} value={draft.heightCue} onChange={(v) => set({ heightCue: v })} />
      <Field id="p-age" label={t.age} value={draft.approximateAge} onChange={(v) => set({ approximateAge: v })} />
      <Field id="p-hair" label={t.hair} value={draft.hair} onChange={(v) => set({ hair: v })} />
      <div>
        <label htmlFor="p-other" className="text-sm text-slate-700">
          {t.otherDetails}
        </label>
        <textarea id="p-other" className={`${input} h-24`} value={draft.otherDetails} onChange={(e) => set({ otherDetails: e.target.value })} />
      </div>
    </div>
  );
}
