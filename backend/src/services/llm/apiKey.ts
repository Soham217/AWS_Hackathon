import fs = require('fs');
import path = require('path');

const KEY_NAME = 'NVIDIA_API_KEY';

/** True in the deployed container (Dockerfile sets NODE_ENV=production; ECS sets the metadata URI). */
export function isDeployed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' || Boolean(env.ECS_CONTAINER_METADATA_URI_V4 ?? env.ECS_CONTAINER_METADATA_URI);
}

/** Repo-root .secrets/nvidia.env (gitignored, dockerignored). Local development only. */
export function localSecretsFile(): string {
  return path.resolve(__dirname, '..', '..', '..', '..', '.secrets', 'nvidia.env');
}

/**
 * The NVIDIA API key: the NVIDIA_API_KEY environment variable first. Only outside the deployed container,
 * the gitignored .secrets/nvidia.env is the fallback. Returns undefined when there is none. The key is
 * never logged and never written anywhere.
 */
export function loadNvidiaApiKey(env: NodeJS.ProcessEnv = process.env, file: string = localSecretsFile()): string | undefined {
  const fromEnv = env[KEY_NAME]?.trim();
  if (fromEnv) return fromEnv;
  if (isDeployed(env)) return undefined;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === KEY_NAME) {
      const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (v) return v;
    }
  }
  return undefined;
}
