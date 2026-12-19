/** Audio containers the browser recorder produces (webm/opus on Chrome and Firefox desktop, ogg/opus on Firefox, mp4/aac on Safari). */
export const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];

export const AUDIO_EXTENSIONS: Record<AudioType, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4' };

/** Voice descriptions are at most 60 seconds, which fits well under this. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export function audioTypeFromKey(key: string): AudioType | null {
  const ext = key.slice(key.lastIndexOf('.') + 1);
  return AUDIO_TYPES.find((t) => AUDIO_EXTENSIONS[t] === ext) ?? null;
}

/** Returns the audio container that the leading bytes prove, or null. Checks magic bytes, not the declared type. */
export function sniffAudioType(head: Uint8Array): AudioType | null {
  const ascii = (from: number, s: string) => head.length >= from + s.length && [...s].every((c, i) => head[from + i] === c.charCodeAt(0));
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'audio/webm';
  if (ascii(0, 'OggS')) return 'audio/ogg';
  if (ascii(4, 'ftyp')) return 'audio/mp4';
  return null;
}
