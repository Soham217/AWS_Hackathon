import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

interface Health {
  modelProvider?: { provider: string; modelId: string };
}

/** Footer badge: which model provider and model the backend uses (GET /api/health, ADR 0004). */
export function ModelProviderBadge() {
  const [text, setText] = useState('Model provider: checking...');

  useEffect(() => {
    let cancelled = false;
    api
      .get<Health>('/health')
      .then((r) => {
        const m = r.data.modelProvider;
        if (!cancelled) setText(m ? `Model provider: ${m.provider}/${m.modelId}` : 'Model provider: unknown');
      })
      .catch(() => {
        if (!cancelled) setText('Model provider: unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <footer className="px-4 py-3 text-xs text-slate-500" data-testid="model-provider-badge">
      <span className="rounded bg-slate-200 px-2 py-1 font-mono">{text}</span>
    </footer>
  );
}
