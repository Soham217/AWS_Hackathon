import { describe, expect, it } from 'vitest';
import { sniffImageType } from '../../src/utils/imageType';
import { hashUploadToken, newUploadToken, uploadTokenMatches } from '../../src/utils/uploadToken';

describe('sniffImageType', () => {
  it('recognises JPEG, PNG and WebP by magic bytes', () => {
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('image/jpeg');
    expect(sniffImageType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe('image/png');
    expect(sniffImageType(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp');
  });

  it('rejects other content, including text and a RIFF file that is not WebP', () => {
    expect(sniffImageType(Buffer.from('<html>hello</html>'))).toBeNull();
    expect(sniffImageType(Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeNull();
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
  });
});

describe('upload token', () => {
  it('matches only the token it was made for', () => {
    const a = newUploadToken();
    const b = newUploadToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashUploadToken(a.token));
    expect(uploadTokenMatches(a.token, a.hash)).toBe(true);
    expect(uploadTokenMatches(b.token, a.hash)).toBe(false);
    expect(uploadTokenMatches(undefined, a.hash)).toBe(false);
    expect(uploadTokenMatches(a.token, undefined)).toBe(false);
  });
});
