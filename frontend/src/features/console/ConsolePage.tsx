import { useCallback, useEffect, useState } from 'react';
import { currentUsername, getAccessToken, signOut } from '../../lib/auth';
import { SignIn } from './SignIn';
import { OpenCases } from './OpenCases';
import { FleetMapPanel } from './panels/FleetMapPanel';
import { MatchAlertsPanel } from './panels/MatchAlertsPanel';
import { ModelProviderBadge } from './ModelProviderBadge';

/** Central Coordinator console. Requires a Cognito sign-in. */
export function ConsolePage() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    getAccessToken().then((t) => setSignedIn(Boolean(t)));
  }, []);
  useEffect(() => refresh(), [refresh]);

  if (signedIn === null) return <p className="p-4 text-slate-500">Loading...</p>;
  if (!signedIn) return <SignIn onSignedIn={refresh} />;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-slate-800 px-4 py-3 text-white">
        <h1 className="font-semibold">SafeHaven Aerial · Central Coordinator</h1>
        <div className="flex items-center gap-3 text-sm">
          <span>{currentUsername()}</span>
          <button
            className="rounded bg-slate-600 px-3 py-1"
            onClick={() => {
              signOut();
              setSignedIn(false);
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="p-4">
        <FleetMapPanel onUnauthorized={() => setSignedIn(false)} />
        <MatchAlertsPanel onUnauthorized={() => setSignedIn(false)} />
        <OpenCases onUnauthorized={() => setSignedIn(false)} />
      </main>
      <ModelProviderBadge />
    </div>
  );
}
