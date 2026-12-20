import { useCallback, useEffect, useState } from 'react';
import { Brand } from '../../components/Brand';
import { currentUsername, getAccessToken, signOut } from '../../lib/auth';
import { SignIn } from './SignIn';
import { OpenCases } from './OpenCases';
import { FleetMapPanel } from './panels/FleetMapPanel';
import { DroneFeedPanel } from './panels/DroneFeedPanel';
import { MatchAlertsPanel } from './panels/MatchAlertsPanel';
import { VolunteerPanel } from './panels/VolunteerPanel';
import { ModelProviderBadge } from './ModelProviderBadge';

function LoadingScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-paper">
      <Brand tone="dark" />
      <div className="flex items-center gap-2 text-sm text-muted">
        <svg className="h-4 w-4 animate-spin text-muted" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
        </svg>
        Loading the console…
      </div>
    </div>
  );
}

/** Central Coordinator console (desktop web). Requires a Cognito sign-in. */
export function ConsolePage() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    getAccessToken().then((t) => setSignedIn(Boolean(t)));
  }, []);
  useEffect(() => refresh(), [refresh]);

  if (signedIn === null) return <LoadingScreen />;
  if (!signedIn) return <SignIn onSignedIn={refresh} />;

  return (
    <div className="min-h-screen bg-paper">
      {/* ── Global bar ── */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-ink">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-3">
          <Brand tone="light" />
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-[11px] font-medium text-white/60 ring-1 ring-white/10 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-mint" />
              Live
            </span>
            <span className="hidden text-xs text-white/50 md:inline">{currentUsername()}</span>
            <button
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/80 transition-all duration-150 hover:bg-white/10 active:scale-[0.97]"
              onClick={() => { signOut(); setSignedIn(false); }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* ── Dashboard ── */}
      <main className="mx-auto max-w-[1440px] px-5 py-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="sh-eyebrow">Live operations</p>
            <h1 className="mt-1 font-display text-[26px] font-bold tracking-tight text-ink">Response overview</h1>
          </div>
          <p className="text-[12px] text-muted">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · Winter Fair
          </p>
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-7">
            <MatchAlertsPanel onUnauthorized={() => setSignedIn(false)} />
            <OpenCases onUnauthorized={() => setSignedIn(false)} />
          </div>
          <aside className="min-w-0 space-y-7">
            <DroneFeedPanel onUnauthorized={() => setSignedIn(false)} />
            <VolunteerPanel onUnauthorized={() => setSignedIn(false)} />
            <FleetMapPanel onUnauthorized={() => setSignedIn(false)} />
          </aside>
        </div>
      </main>
      <ModelProviderBadge />
    </div>
  );
}
