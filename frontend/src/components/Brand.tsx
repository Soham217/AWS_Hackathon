/** Shared SafeHaven mark and wordmark for the Parent page and the coordinator console. */

export function ShieldMark({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M24 4l16 6.5V24c0 9.6-6.7 17.2-16 20-9.3-2.8-16-10.4-16-20V10.5L24 4z" fill="currentColor" />
      <path d="M24 34s-8-5-8-10.6A4.4 4.4 0 0124 20a4.4 4.4 0 018 3.4C32 29 24 34 24 34z" fill="#FF6B3D" />
    </svg>
  );
}

export function Brand({
  tone = 'light',
  subtitle = 'Central Coordinator',
  className = '',
}: {
  /** light = white text for a dark surface, dark = ink text for a light surface */
  tone?: 'light' | 'dark';
  subtitle?: string;
  className?: string;
}) {
  const onDark = tone === 'light';
  return (
    <div className={`flex min-w-0 items-center gap-2.5 ${className}`}>
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
          onDark ? 'bg-white/10 text-white ring-1 ring-white/15' : 'bg-ink text-white shadow-sm'
        }`}
      >
        <ShieldMark className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <span className={`block truncate font-display text-[15px] font-semibold leading-none tracking-tight ${onDark ? 'text-white' : 'text-ink'}`}>
          SafeHaven Aerial
        </span>
        <span className={`mt-1 block text-[9px] font-bold uppercase tracking-[0.2em] ${onDark ? 'text-white/45' : 'text-muted'}`}>{subtitle}</span>
      </span>
    </div>
  );
}
