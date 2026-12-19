import fs = require('fs');
import path = require('path');
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PRESIGN_SECONDS, presignLifetime } from '../../src/utils/presign';
import { errorCode, sanitizeDetails } from '../../src/services/auditService';
import { logger } from '../../src/utils/logger';
import { parseDetectionConfig } from '../../src/utils/config';

const detectionJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'detection.json'), 'utf8'));

describe('presignLifetime (link lifetimes, ticket 11)', () => {
  it('uses the configured lifetime by default', () => {
    expect(presignLifetime(900)).toBe(900);
  });
  it('clamps a requested lifetime above the configured cap', () => {
    expect(presignLifetime(900, 3600)).toBe(900);
    expect(presignLifetime(900, 901)).toBe(900);
  });
  it('allows a shorter lifetime than the cap', () => {
    expect(presignLifetime(900, 60)).toBe(60);
    expect(presignLifetime(900, 1)).toBe(1);
  });
  it('never exceeds 24 hours even when the config does', () => {
    expect(presignLifetime(999_999)).toBe(MAX_PRESIGN_SECONDS);
    expect(presignLifetime(999_999, 999_999)).toBe(86_400);
  });
  it('never returns less than 1 second', () => {
    expect(presignLifetime(900, 0)).toBe(1);
    expect(presignLifetime(900, -5)).toBe(1);
    expect(presignLifetime(0)).toBe(1);
  });
  it('ignores a non-finite request', () => {
    expect(presignLifetime(900, Number.NaN)).toBe(900);
  });
});

describe('audit entries hold no personal data', () => {
  it('keeps ids, statuses and numbers', () => {
    expect(sanitizeDetails({ alertId: 'a1b2c3d4e5f6', status: 'timed_out', count: 3, ok: true, none: null })).toEqual({ alertId: 'a1b2c3d4e5f6', status: 'timed_out', count: 3, ok: true, none: null });
  });
  it('drops keys that could carry personal data, whatever the value', () => {
    const out = sanitizeDetails({ parentEmail: 'x', photoKey: 'k', transcript: 't', description: 'd', portfolio: 'p', frameUrl: 'u', uploadToken: 't', text: 'x', status: 'ok' });
    expect(out).toEqual({ status: 'ok' });
  });
  it('redacts values that look like emails, links or free text', () => {
    const out = sanitizeDetails({ a: 'parent@example.com', b: 'https://x.example/y?X-Amz-Signature=1', c: 'a red jacket and blue backpack', d: 'x'.repeat(100) });
    expect(Object.values(out)).toEqual(['[redacted]', '[redacted]', '[redacted]', '[redacted]']);
  });
  it('drops nested objects and undefined', () => {
    expect(sanitizeDetails({ nested: { a: 1 } as unknown as string, gone: undefined })).toEqual({});
  });
  it('reduces an error string to its code', () => {
    expect(errorCode('MessageRejected: Email address is not verified. parent@example.com')).toBe('MessageRejected');
    expect(errorCode(undefined)).toBe('Error');
  });
});

describe('detection config: audit retention', () => {
  it('defaults to 24 hours', () => {
    expect(parseDetectionConfig(detectionJson).audit.retentionHours).toBe(24);
  });
  it('accepts a shorter retention and rejects one above the 24 hour limit', () => {
    expect(parseDetectionConfig({ ...detectionJson, audit: { retentionHours: 6 } }).audit.retentionHours).toBe(6);
    expect(() => parseDetectionConfig({ ...detectionJson, audit: { retentionHours: 48 } })).toThrow(/audit/);
  });
});

describe('logs never contain a URL', () => {
  afterEach(() => vi.restoreAllMocks());

  function captured(fn: () => void): string {
    const lines: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((s: string) => (lines.push(String(s)), true)) as typeof process.stdout.write);
    vi.spyOn(process.stderr, 'write').mockImplementation(((s: string) => (lines.push(String(s)), true)) as typeof process.stderr.write);
    fn();
    return lines.join('');
  }

  it('redacts url-named fields and URL values, including inside error text', () => {
    const presigned = 'https://safehaven-data.s3.us-east-1.amazonaws.com/cases/x/annotated/y.jpg?X-Amz-Signature=abcdef&X-Amz-Expires=900';
    const out = captured(() => {
      logger.info('test', { annotatedFrameUrl: presigned, uploadUrl: presigned, error: `request to ${presigned} failed`, other: `see ${presigned}` });
    });
    expect(out).not.toMatch(/amazonaws\.com/);
    expect(out).not.toMatch(/X-Amz-Signature=abc/);
    expect(out).toContain('[redacted]');
    expect(out).toContain('[redacted-url]');
  });

  /**
   * Lint-style heuristic over the backend sources: every logger.<level>( call is extracted (balanced parentheses).
   * After the leading message literal is removed, its arguments must not mention an identifier or key containing
   * "url", or the presigner. It cannot prove a value is not a URL, which is why the logger itself also redacts
   * URL-shaped values at runtime (test above).
   */
  const CALL = /logger\.(info|warn|error)\(/g;
  function loggingCalls(source: string): string[] {
    const calls: string[] = [];
    for (const m of source.matchAll(CALL)) {
      let depth = 1;
      let i = m.index! + m[0].length;
      const start = i;
      let quote: string | null = null;
      for (; i < source.length && depth > 0; i++) {
        const ch = source[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      calls.push(source.slice(start, i - 1));
    }
    return calls;
  }
  const withoutMessage = (args: string) => args.replace(/^\s*(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)\s*,?/, '');
  const offending = (args: string) => /\w*url\w*|presign|getSignedUrl/i.test(withoutMessage(args));

  function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
  }

  it('the heuristic flags a logging call that passes a URL', () => {
    expect(loggingCalls("logger.info('x', { frameUrl })")).toHaveLength(1);
    expect(offending("'x', { frameUrl }")).toBe(true);
    expect(offending("'could not presign the frame', { caseId }")).toBe(false);
  });

  it('no logging call in backend/src passes a URL or presigned value', () => {
    const root = path.resolve(__dirname, '..', '..', 'src');
    const bad: string[] = [];
    let calls = 0;
    for (const file of sources(root)) {
      for (const args of loggingCalls(fs.readFileSync(file, 'utf8'))) {
        calls++;
        if (offending(args)) bad.push(`${path.relative(root, file)}: logger(${args.slice(0, 80)})`);
      }
    }
    expect(calls).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});