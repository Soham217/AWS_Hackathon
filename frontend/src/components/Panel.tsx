import type { ReactNode } from 'react';

/**
 * One console dashboard section: a display-font title, an optional count, a subtitle and actions.
 * Keeps the spacing and hierarchy identical across the fleet, alert, volunteer and case panels.
 */
export function Panel({
  title,
  subtitle,
  count,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="font-display text-[17px] font-semibold tracking-tight text-ink">{title}</h2>
          {count !== undefined && (
            <span className="rounded-full bg-paper-dim px-2 py-0.5 text-[11px] font-semibold text-muted">{count}</span>
          )}
        </div>
        {action}
      </div>
      {subtitle && <p className="mb-3 text-[12.5px] leading-5 text-muted">{subtitle}</p>}
      {children}
    </section>
  );
}
