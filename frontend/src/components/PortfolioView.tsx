import type { Portfolio } from '../lib/types';

function Row({ label, value, wide }: { label: string; value: string | null | undefined; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">{label}</dt>
      <dd className={`mt-0.5 text-[12.5px] leading-5 ${wide ? 'italic text-ink-soft' : 'text-ink'}`}>
        {value || <span className="italic text-muted/50">not given</span>}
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
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-card p-3.5 sm:grid-cols-2">
      <Row label="Clothing"     value={portfolio.clothing.map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ')} />
      <Row label="Jacket"       value={portfolio.jacketColour} />
      <Row label="Backpack"     value={backpack} />
      <Row label="Height"       value={portfolio.heightCue} />
      <Row label="Approx. age"  value={portfolio.approximateAge} />
      <Row label="Hair"         value={portfolio.hair} />
      <Row label="Other"        value={portfolio.otherDetails.join(', ')} />
      <Row label="Original text" value={portfolio.originalText} wide />
    </dl>
  );
}
