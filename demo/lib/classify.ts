/**
 * Splits "could not run because of the account" from "ran and behaved wrongly".
 *
 * BLOCKED(access): the real AWS call was refused for an account reason (Bedrock hold, SES identity not verified,
 *                  expired credentials ...). Nothing is wrong with the product behaviour. Waiting on AWS access.
 * FAIL(behaviour): everything else. The product did something wrong, or an expectation did not hold.
 *
 * Pure functions, unit-tested in backend/test/unit/demoClassify.test.ts.
 */

export type ErrorKind = 'access' | 'behaviour';

interface AccessRule {
  pattern: RegExp;
  /** Plain-language "what is missing". */
  waitingOn: string;
}

const ACCESS_RULES: AccessRule[] = [
  { pattern: /Operation not allowed/i, waitingOn: 'Amazon Bedrock model access (account-level hold)' },
  { pattern: /don't have access to the model|model access|AccessDeniedException.*bedrock|bedrock.*AccessDenied/i, waitingOn: 'Amazon Bedrock model access' },
  { pattern: /SubscriptionRequired|not subscribed|OptInRequired/i, waitingOn: 'a service subscription (for example Amazon Transcribe)' },
  { pattern: /MessageRejected|Email address is not verified|not verified|sandbox/i, waitingOn: 'Amazon SES verified identities (sender, and recipient while in the SES sandbox)' },
  { pattern: /ExpiredToken|InvalidClientTokenId|UnrecognizedClientException|security token|Unable to locate credentials|Could not load credentials|CredentialsProviderError/i, waitingOn: 'valid AWS credentials (set AWS_PROFILE or sign in again)' },
  { pattern: /AccessDenied|not authorized to perform|UnauthorizedOperation|is not authorized/i, waitingOn: 'IAM permission for the identity running this test' },
  { pattern: /AccountSuspended|AccountDisabled/i, waitingOn: 'the AWS account status' },
];

export function classifyError(text: string): ErrorKind {
  return ACCESS_RULES.some((r) => r.pattern.test(text)) ? 'access' : 'behaviour';
}

/** What to say the run is waiting on, for a BLOCKED(access) error. */
export function waitingOn(text: string): string {
  return ACCESS_RULES.find((r) => r.pattern.test(text))?.waitingOn ?? 'AWS account access';
}

export type Status = 'PASS' | 'FAIL' | 'BLOCKED(access)' | 'BLOCKED(input)' | 'SKIP' | 'WARN';

/** FAIL(behaviour) is printed as FAIL; the kind decides FAIL vs BLOCKED(access). */
export function statusForError(text: string): Status {
  return classifyError(text) === 'access' ? 'BLOCKED(access)' : 'FAIL';
}

/** Exit code: 1 when any behaviour check failed, 3 when nothing failed but something is blocked, else 0. */
export function exitCodeFor(statuses: Status[]): number {
  if (statuses.includes('FAIL')) return 1;
  if (statuses.some((s) => s.startsWith('BLOCKED'))) return 3;
  return 0;
}

export interface DeletedCaseItemCheck {
  ok: boolean;
  problems: string[];
}

const TOMBSTONE_FIELDS = new Set(['caseId', 'status', 'confirmedAt', 'closedAt', 'expiresAt']);

/** A tombstone keeps no personal field (ADR 0002, ticket 10). */
export function checkTombstone(item: Record<string, unknown> | undefined, expectedStatus: string): DeletedCaseItemCheck {
  if (!item) return { ok: false, problems: ['no tombstone item found'] };
  const problems: string[] = [];
  const extra = Object.keys(item).filter((k) => !TOMBSTONE_FIELDS.has(k));
  if (extra.length) problems.push(`personal or unexpected fields remain: ${extra.join(', ')}`);
  if (item.status !== expectedStatus) problems.push(`status is ${String(item.status)}, expected ${expectedStatus}`);
  if (expectedStatus === 'confirmed' && !item.confirmedAt) problems.push('confirmedAt missing');
  if (typeof item.expiresAt !== 'number') problems.push('expiresAt missing');
  return { ok: problems.length === 0, problems };
}

/** True when a base64 string decodes to MPEG audio (ID3 tag or MPEG frame sync) of plausible size. */
export function looksLikeMp3(base64: string): boolean {
  const buf = Buffer.from(base64, 'base64');
  if (buf.length < 1000) return false;
  const id3 = buf.subarray(0, 3).toString('latin1') === 'ID3';
  const sync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
  return id3 || sync;
}

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/** Audit rows must hold no personal data. Returns the forbidden values that appear in the serialised entries. */
export function personalDataInAudit(entries: unknown, forbidden: string[]): string[] {
  const text = JSON.stringify(entries);
  return forbidden.filter((v) => v.trim().length >= 4 && text.includes(v));
}
