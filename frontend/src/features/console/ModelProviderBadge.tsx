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
    <footer className="mx-auto flex max-w-[1440px] justify-center px-5 pb-6 pt-2" data-testid="model-provider-badge">
      <span className="rounded-full border border-line bg-card px-3 py-1.5 font-mono text-[10.5px] text-muted shadow-sm">{text}</span>
    </footer>
  );
}
