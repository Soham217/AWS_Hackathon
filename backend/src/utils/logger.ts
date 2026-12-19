type Level = 'info' | 'warn' | 'error';

const REDACT = /authorization|password|token|secret|key|photo|image|audio|bytes|cookie|url|link/i;
/** Presigned and other links carry credentials in the query string: no URL is ever logged (ticket 11). */
const URL_VALUE = /https?:\/\/\S+|X-Amz-(Signature|Credential|Security-Token)=\S+/gi;

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 3) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = REDACT.test(k) ? '[redacted]' : sanitize(v, depth + 1);
    return out;
  }
  if (typeof value === 'string') {
    const clean = value.replace(URL_VALUE, '[redacted-url]');
    return clean.length > 300 ? clean.slice(0, 300) + '...' : clean;
  }
  return value;
}

function write(level: Level, msg: string, fields?: Record<string, unknown>): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...(fields ? (sanitize(fields) as object) : {}) });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}

/** Structured JSON logger. Sensitive field names are redacted; never pass photo bytes or tokens. */
export const logger = {
  info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write('error', msg, fields),
};