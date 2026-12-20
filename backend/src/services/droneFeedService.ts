import crypto = require('crypto');
import fs = require('fs');

/**
 * Short-lived signed links for the coordinator's drone video. The `<video>` element cannot send the
 * Cognito bearer header, so the authenticated console asks for a signed URL and the stream endpoint
 * checks the HMAC instead. The secret is per process: a restart invalidates old links.
 */
export const FEED_TOKEN_TTL_SECONDS = 15 * 60;

export interface DroneFeedService {
  readonly ttlSeconds: number;
  /** A fresh signed stream URL (relative to the API origin). */
  issue(): { streamUrl: string; expiresInSeconds: number };
  verify(token: string | undefined): boolean;
  /** The footage file, when it exists on this server. */
  videoPath(): string | undefined;
}

export function createDroneFeedService(opts: {
  videoPath: string | undefined;
  ttlSeconds?: number;
  now?: () => number;
  secret?: Buffer;
}): DroneFeedService {
  const secret = opts.secret ?? crypto.randomBytes(32);
  const ttl = opts.ttlSeconds ?? FEED_TOKEN_TTL_SECONDS;
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const sign = (expires: number) => crypto.createHmac('sha256', secret).update(String(expires)).digest('base64url');

  return {
    ttlSeconds: ttl,
    issue() {
      const expires = now() + ttl;
      const token = `${expires}.${sign(expires)}`;
      return { streamUrl: `/api/drone-feed/stream?token=${token}`, expiresInSeconds: ttl };
    },
    verify(token) {
      if (!token) return false;
      const [rawExpires, signature] = token.split('.');
      const expires = Number(rawExpires);
      if (!Number.isInteger(expires) || expires <= now() || !signature) return false;
      const expected = Buffer.from(sign(expires));
      const got = Buffer.from(signature);
      return expected.length === got.length && crypto.timingSafeEqual(expected, got);
    },
    videoPath() {
      if (!opts.videoPath) return undefined;
      try {
        return fs.statSync(opts.videoPath).isFile() ? opts.videoPath : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
