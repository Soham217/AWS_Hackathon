import type { Portfolio } from '../lib/types';

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-x-3 py-1.5 text-sm border-b border-slate-100 last:border-0">
      <dt className="font-medium text-slate-500">{label}</dt>
      <dd className="text-slate-800">
        {value || <span className="text-slate-300 italic">not given</span>}
      </dd>
    </div>
  );
}

/** Read-only view of a Portfolio. Shared by the report page and the console. */
export function PortfolioView({ portfolio }: { portfolio: Portfolio }) {
  const backpack =
    portfolio.backpack.present === null
      ? null
      : portfolio.backpack.present
        ? `yes${portfolio.backpack.colour ? `, ${portfolio.backpack.colour}` : ''}`
        : 'no';

  return (
    <dl className="rounded-lg border border-slate-100 bg-white px-3 py-1 shadow-sm">
      <Row label="Clothing"     value={portfolio.clothing.map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ')} />
      <Row label="Jacket"       value={portfolio.jacketColour} />
      <Row label="Backpack"     value={backpack} />
      <Row label="Height"       value={portfolio.heightCue} />
      <Row label="Approx. age"  value={portfolio.approximateAge} />
      <Row label="Hair"         value={portfolio.hair} />
      <Row label="Other"        value={portfolio.otherDetails.join(', ')} />
      <Row label="Original text" value={portfolio.originalText} />
    </dl>
  );
}
