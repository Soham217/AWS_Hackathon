import { describe, expect, it } from 'vitest';
import {
  checkTombstone,
  classifyError,
  exitCodeFor,
  hasDevanagari,
  looksLikeMp3,
  personalDataInAudit,
  statusForError,
  waitingOn,
} from '../../../demo/lib/classify';

describe('demo suite error classification', () => {
  it('treats account refusals as BLOCKED(access)', () => {
    for (const text of [
      'ValidationException: Operation not allowed',
      'MessageRejected: Email address is not verified. The following identities failed the check',
      'AccessDeniedException: User is not authorized to perform: ses:SendEmail',
      'ExpiredToken: The security token included in the request is expired',
      'SubscriptionRequiredException: The AWS Access Key Id needs a subscription for the service',
    ]) {
      expect(classifyError(text)).toBe('access');
      expect(statusForError(text)).toBe('BLOCKED(access)');
    }
  });

  it('treats product errors as FAIL', () => {
    for (const text of ['500 internal: boom', '409 conflict: alert is not pending', 'expected 0 rows, got 3']) {
      expect(classifyError(text)).toBe('behaviour');
      expect(statusForError(text)).toBe('FAIL');
    }
  });

  it('says what is missing in plain language', () => {
    expect(waitingOn('ValidationException: Operation not allowed')).toMatch(/Bedrock/);
    expect(waitingOn('MessageRejected: Email address is not verified')).toMatch(/SES/);
  });

  it('exit code: FAIL beats BLOCKED beats pass', () => {
    expect(exitCodeFor(['PASS', 'SKIP', 'WARN'])).toBe(0);
    expect(exitCodeFor(['PASS', 'BLOCKED(access)'])).toBe(3);
    expect(exitCodeFor(['BLOCKED(input)'])).toBe(3);
    expect(exitCodeFor(['BLOCKED(access)', 'FAIL'])).toBe(1);
  });
});

describe('demo suite evidence checks', () => {
  it('accepts a tombstone with only the non-personal fields', () => {
    expect(checkTombstone({ caseId: 'a', status: 'confirmed', confirmedAt: 'x', expiresAt: 1 }, 'confirmed').ok).toBe(true);
  });

  it('rejects a tombstone that kept personal fields or has the wrong status', () => {
    const r = checkTombstone({ caseId: 'a', status: 'open', parentEmail: 'p@example.com', portfolio: {}, expiresAt: 1 }, 'confirmed');
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/parentEmail, portfolio/);
    expect(r.problems.join(' ')).toMatch(/status is open/);
    expect(checkTombstone(undefined, 'confirmed').ok).toBe(false);
  });

  it('recognises MPEG audio and rejects other bytes', () => {
    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 1)]).toString('base64');
    const sync = Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(2000, 1)]).toString('base64');
    expect(looksLikeMp3(mp3)).toBe(true);
    expect(looksLikeMp3(sync)).toBe(true);
    expect(looksLikeMp3(Buffer.alloc(2000, 0x41).toString('base64'))).toBe(false);
    expect(looksLikeMp3(Buffer.from('ID3').toString('base64'))).toBe(false);
  });

  it('detects Devanagari text', () => {
    expect(hasDevanagari('यहाँ एक बच्चा है')).toBe(true);
    expect(hasDevanagari('a child is here')).toBe(false);
  });

  it('finds personal values in audit entries', () => {
    const entries = [{ action: 'case_created', details: { zone: 'main-gate' } }];
    expect(personalDataInAudit(entries, ['blue jacket', 'p@example.com'])).toEqual([]);
    expect(personalDataInAudit([{ details: { note: 'p@example.com' } }], ['p@example.com'])).toEqual(['p@example.com']);
  });
});
