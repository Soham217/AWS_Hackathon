import { describe, expect, it } from 'vitest';
import fs = require('fs');
import path = require('path');
import { createPendingConfirmationHandler } from '../../src/services/confirmationHandler';
import { checkDecidable } from '../../src/services/decisionService';
import { isExpired } from '../../src/services/timeoutService';
import { parseDetectionConfig } from '../../src/utils/config';
import { alertIdSchema, closeCaseSchema } from '../../src/utils/validation';

describe('isExpired', () => {
  const created = '2026-01-01T10:00:00.000Z';
  const t = Date.parse(created);
  it('is false before the timeout and true at and after it', () => {
    expect(isExpired({ createdAt: created }, t + 29 * 60_000, 30)).toBe(false);
    expect(isExpired({ createdAt: created }, t + 30 * 60_000, 30)).toBe(true);
    expect(isExpired({ createdAt: created }, t + 31 * 60_000, 30)).toBe(true);
  });
  it('supports fractional minutes', () => {
    expect(isExpired({ createdAt: created }, t + 31_000, 0.5)).toBe(true);
    expect(isExpired({ createdAt: created }, t + 29_000, 0.5)).toBe(false);
  });
});

describe('checkDecidable', () => {
  it('404 for a missing Case, then a missing alert', () => {
    expect(() => checkDecidable(undefined, undefined)).toThrow(expect.objectContaining({ status: 404, code: 'case_not_found' }));
    expect(() => checkDecidable({ status: 'open' }, undefined)).toThrow(expect.objectContaining({ status: 404, code: 'alert_not_found' }));
  });
  it('409 when the Case is not open or the alert is not pending', () => {
    expect(() => checkDecidable({ status: 'timed_out' }, { status: 'pending' })).toThrow(expect.objectContaining({ status: 409, code: 'case_not_open' }));
    expect(() => checkDecidable({ status: 'open' }, { status: 'dismissed' })).toThrow(expect.objectContaining({ status: 409, code: 'alert_not_pending' }));
  });
  it('409 for a closed Case even when its alert rows are already deleted (ticket 10 deletion)', () => {
    expect(() => checkDecidable({ status: 'closed_found_elsewhere' }, undefined)).toThrow(expect.objectContaining({ status: 409, code: 'case_not_open' }));
  });
  it('passes for an open Case with a pending alert', () => {
    expect(() => checkDecidable({ status: 'open' }, { status: 'pending' })).not.toThrow();
  });
});

describe('request schemas', () => {
  it('accepts worker alert ids and rejects odd ones', () => {
    expect(alertIdSchema.safeParse('0123456789abcdef0123456789abcdef').success).toBe(true);
    expect(alertIdSchema.safeParse('../etc').success).toBe(false);
    expect(alertIdSchema.safeParse('x').success).toBe(false);
  });
  it('close body: empty or found_elsewhere only', () => {
    expect(closeCaseSchema.safeParse({}).success).toBe(true);
    expect(closeCaseSchema.safeParse({ reason: 'found_elsewhere' }).success).toBe(true);
    expect(closeCaseSchema.safeParse({ reason: 'timed_out' }).success).toBe(false);
    expect(closeCaseSchema.safeParse({ other: 1 }).success).toBe(false);
  });
});

describe('timeouts config', () => {
  const detection = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'detection.json'), 'utf8'));
  it('reads timeouts.checkSeconds from the shipped config', () => {
    expect(parseDetectionConfig(detection).timeouts.checkSeconds).toBe(15);
  });
  it('defaults to 15 when absent and rejects non-positive values', () => {
    const { timeouts: _t, ...rest } = detection;
    expect(parseDetectionConfig(rest).timeouts.checkSeconds).toBe(15);
    expect(() => parseDetectionConfig({ ...detection, timeouts: { checkSeconds: 0 } })).toThrow(/checkSeconds/);
  });
});

describe('pending ConfirmationHandler', () => {
  it('resolves without doing anything', async () => {
    const h = createPendingConfirmationHandler();
    await expect(h.onConfirmed({ caseId: 'c', alertId: 'a' })).resolves.toBeUndefined();
    await expect(h.onConfirmed({ caseId: 'c', alertId: 'a' })).resolves.toBeUndefined();
  });
});
