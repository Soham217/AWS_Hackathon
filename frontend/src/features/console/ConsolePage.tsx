import { useCallback, useEffect, useState } from 'react';
import { currentUsername, getAccessToken, signOut } from '../../lib/auth';
import { SignIn } from './SignIn';
import { OpenCases } from './OpenCases';
import { FleetMapPanel } from './panels/FleetMapPanel';
import { MatchAlertsPanel } from './panels/MatchAlertsPanel';
import { VolunteerPanel } from './panels/VolunteerPanel';
import { ModelProviderBadge } from './ModelProviderBadge';

/** Central Coordinator console. Requires a Cognito sign-in. */
export function ConsolePage() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    getAccessToken().then((t) => setSignedIn(Boolean(t)));
  }, []);
  useEffect(() => refresh(), [refresh]);

  if (signedIn === null) return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <svg className="h-4 w-4 animate-spin text-slate-400" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
        </svg>
        Loading…
      </div>
    </div>
  );

  if (!signedIn) return <SignIn onSignedIn={refresh} />;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ── Header ── */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-slate-900 shadow-panel">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3">
          <div className="flex items-center gap-2.5">
            {/* logo dot */}
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-green-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500" />
            </span>
            <h1 className="text-sm font-semibold text-white tracking-wide">
              SafeHaven Aerial
              <span className="ml-1.5 font-normal text-slate-400">· Central Coordinator</span>
            </h1>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-400">{currentUsername()}</span>
            <button
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 transition-colors hover:bg-slate-700 active:scale-[0.97]"
              onClick={() => { signOut(); setSignedIn(false); }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* ── Content ── */}
      <main className="mx-auto max-w-5xl space-y-6 p-5 animate-fade-in">
        <FleetMapPanel onUnauthorized={() => setSignedIn(false)} />
        <MatchAlertsPanel onUnauthorized={() => setSignedIn(false)} />
        <VolunteerPanel onUnauthorized={() => setSignedIn(false)} />
        <OpenCases onUnauthorized={() => setSignedIn(false)} />
      </main>
      <ModelProviderBadge />
    </div>
  );
}
