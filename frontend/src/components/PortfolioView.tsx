import type { Portfolio } from '../lib/types';

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-slate-500">{label}</dt>
      <dd>{value || <span className="text-slate-400">not given</span>}</dd>
    </div>
  );
}

/** Read-only view of a Portfolio. Shared by the Parent page and the console. */
export function PortfolioView({ portfolio }: { portfolio: Portfolio }) {
  const backpack =
    portfolio.backpack.present === null ? null : portfolio.backpack.present ? `yes${portfolio.backpack.colour ? `, ${portfolio.backpack.colour}` : ''}` : 'no';
  return (
    <dl className="space-y-1 text-sm">
      <Row label="Clothing" value={portfolio.clothing.map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ')} />
      <Row label="Jacket colour" value={portfolio.jacketColour} />
      <Row label="Backpack" value={backpack} />
      <Row label="Height" value={portfolio.heightCue} />
      <Row label="Approx. age" value={portfolio.approximateAge} />
      <Row label="Hair" value={portfolio.hair} />
      <Row label="Other details" value={portfolio.otherDetails.join(', ')} />
      <Row label="Original text" value={portfolio.originalText} />
    </dl>
  );
}
