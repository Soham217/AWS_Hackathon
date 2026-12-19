const MAX_LENGTH = 300;

/**
 * Makes a provider message safe to log and to show: removes API keys and bearer tokens, base64 payloads
 * (images) and anything past 300 characters. Request bodies are never included in the first place.
 */
export function sanitise(message: string, secrets: readonly (string | undefined)[] = []): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 8) out = out.split(s).join('[redacted]');
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/nvapi-[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, '[image data removed]')
    .replace(/[A-Za-z0-9+/=]{200,}/g, '[long data removed]')
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > MAX_LENGTH ? `${out.slice(0, MAX_LENGTH)}...` : out;
}
