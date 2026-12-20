import { useState } from 'react';
import type { FormEvent } from 'react';
import { Brand } from '../../components/Brand';
import { signIn } from '../../lib/auth';

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  );
}

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await signIn(username, password);
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1.05fr_1fr]">
      {/* ── Brand side ── */}
      <aside className="relative hidden overflow-hidden bg-ink px-12 py-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-28 -top-24 h-80 w-80 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-10 top-6 h-48 w-48 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute right-16 top-24 h-2 w-2 rounded-full bg-accent" />
        <div className="pointer-events-none absolute -bottom-24 -left-20 h-72 w-72 rounded-full bg-accent/10 blur-2xl" />

        <Brand tone="light" className="relative" />

        <div className="relative max-w-md">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/45">Central Coordinator</p>
          <h1 className="mt-4 font-display text-[38px] font-bold leading-[1.08] tracking-tight">
            Every drone, every case, one calm desk.
          </h1>
          <p className="mt-4 max-w-sm text-[14px] leading-6 text-white/55">
            Confirm matches, watch the fleet and keep the ground team moving through the fair.
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            {['Human confirmation', '24h data retention', 'Live fleet'].map((label) => (
              <span key={label} className="rounded-full bg-white/5 px-3 py-1 text-[11px] font-medium text-white/60 ring-1 ring-white/10">
                {label}
              </span>
            ))}
          </div>
        </div>

        <p className="relative text-[11px] text-white/35">SafeHaven Aerial · Winter Fair command</p>
      </aside>

      {/* ── Form ── */}
      <main className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="animate-scale-in w-full max-w-[380px]">
          <div className="mb-9 lg:hidden">
            <Brand tone="dark" />
          </div>
          <h1 className="font-display text-[27px] font-bold tracking-tight text-ink">Welcome back.</h1>
          <p className="mt-1.5 text-sm text-muted">Sign in with your coordinator account.</p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            <div>
              <label htmlFor="username" className="sh-label">Username</label>
              <input
                id="username"
                className="sh-input"
                placeholder="Your username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="password" className="sh-label">Password</label>
              <input
                id="password"
                className="sh-input"
                type="password"
                placeholder="Your password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {error && (
              <div role="alert" className="animate-slide-up rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-[13px] leading-5 text-danger">
                {error}
              </div>
            )}

            <button type="submit" disabled={busy} className="sh-btn-primary w-full !py-3">
              {busy && <Spinner />}
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-center text-[11px] leading-5 text-muted">
            Access is limited to trained event staff.<br />Sessions expire automatically.
          </p>
        </div>
      </main>
    </div>
  );
}
