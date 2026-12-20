import fs = require('fs');
import path = require('path');

const NVIDIA_KEY_NAME = 'NVIDIA_API_KEY';
const OPENROUTER_KEY_NAME = 'OPENROUTER_API_KEY';

/** True in the deployed container (Dockerfile sets NODE_ENV=production; ECS sets the metadata URI). */
export function isDeployed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' || Boolean(env.ECS_CONTAINER_METADATA_URI_V4 ?? env.ECS_CONTAINER_METADATA_URI);
}

/** Repo-root .secrets/nvidia.env (gitignored, dockerignored). Local development only. */
export function localSecretsFile(): string {
  return path.resolve(__dirname, '..', '..', '..', '..', '.secrets', 'nvidia.env');
}

/** Repo-root .secrets/.env (gitignored, dockerignored). Local development only. */
export function localEnvFile(): string {
  return path.resolve(__dirname, '..', '..', '..', '..', '.secrets', '.env');
}

function readKeyFromFile(keyName: string, file: string): string | undefined {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === keyName) {
      const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (v) return v;
    }
  }
  return undefined;
}

/**
 * The NVIDIA API key: the NVIDIA_API_KEY environment variable first. Only outside the deployed container,
 * the gitignored .secrets/nvidia.env is the fallback, then .secrets/.env. Returns undefined when there is
 * none. The key is never logged and never written anywhere.
 */
export function loadNvidiaApiKey(env: NodeJS.ProcessEnv = process.env, file: string = localSecretsFile()): string | undefined {
  const fromEnv = env[NVIDIA_KEY_NAME]?.trim();
  if (fromEnv) return fromEnv;
  if (isDeployed(env)) return undefined;
  const fromFile = readKeyFromFile(NVIDIA_KEY_NAME, file);
  if (fromFile || file !== localSecretsFile()) return fromFile;
  return readKeyFromFile(NVIDIA_KEY_NAME, localEnvFile());
}

/** The OpenRouter API key, same rules: OPENROUTER_API_KEY first, then the gitignored .secrets/.env locally. */
export function loadOpenRouterApiKey(env: NodeJS.ProcessEnv = process.env, file: string = localEnvFile()): string | undefined {
  const fromEnv = env[OPENROUTER_KEY_NAME]?.trim();
  if (fromEnv) return fromEnv;
  if (isDeployed(env)) return undefined;
  return readKeyFromFile(OPENROUTER_KEY_NAME, file);
}
