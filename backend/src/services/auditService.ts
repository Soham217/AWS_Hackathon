import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { describeError } from '../utils/errors';
import { logger } from '../utils/logger';

/** Detail values are ids, action names, statuses and error codes only. No personal data (ticket 11). */
export type AuditDetails = Record<string, string | number | boolean | null | undefined>;

export interface AuditInput {
  caseId: string;
  /** Cognito username for Central Coordinator actions, `parent` or `system` otherwise. */
  actor: string;
  /** Lower-case snake_case action name, for example `case_viewed`, `alert_dismissed`. */
  action: string;
  details?: AuditDetails;
}

export interface AuditEntry {
  caseId: string;
  timestamp: string;
  eventId: string;
  actor: string;
  action: string;
  details: Record<string, string | number | boolean | null>;
  /** Epoch seconds, the DynamoDB TTL: now + audit.retentionHours. */
  expiresAt: number;
}

export interface AuditService {
  /**
   * Best effort: never throws. A failed write is logged and counted (`failureCount`, shown on /api/health as
   * `auditWriteFailures`); the action that was being audited goes on. `dedupeSeconds` skips a repeat of the same
   * actor, Case and action inside that window (used for list views that the console polls).
   */
  record(input: AuditInput, opts?: { dedupeSeconds?: number }): Promise<void>;
  /** Entries of one Case, oldest first. */
  list(caseId: string): Promise<AuditEntry[]>;
  failureCount(): number;
}

export const SORT_KEY = 'timestamp#eventId';

/** Detail keys that could carry personal data are dropped whatever their value. */
const FORBIDDEN_KEY = /email|text|photo|transcript|descri|portfolio|url|link|token|key|name|address|phone|password|secret|body|note/i;
/** Values may only be short and built from characters that cannot spell an email address, a URL or a sentence of free text. */
const SAFE_VALUE = /^[A-Za-z0-9_.:-]{0,64}$/;

/** The actor is the staff member's Cognito username (or parent / system). */
const SAFE_ACTOR = /^[A-Za-z0-9_.@+-]{1,128}$/;

/** Keeps only safe detail fields. Exported for tests. */
export function sanitizeDetails(details: AuditDetails | undefined): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(details ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(k) || FORBIDDEN_KEY.test(k)) continue;
    if (typeof v === 'string') out[k] = SAFE_VALUE.test(v) ? v : '[redacted]';
    else if (typeof v === 'number') out[k] = Number.isFinite(v) ? v : null;
    else if (typeof v === 'boolean' || v === null) out[k] = v;
    // anything else (objects, arrays, functions) is dropped
  }
  return out;
}

/** The error name only (a code such as `ResourceNotFoundException`), never the message. */
export function errorCode(error: string | undefined): string {
  const m = /^([A-Za-z][A-Za-z0-9_]{0,60})(:|$)/.exec(error ?? '');
  return m ? m[1] : 'Error';
}

export function createAuditService(
  docs: ddb.DynamoDBDocumentClient,
  aws: Pick<AwsConfig, 'tables' | 'ttlAttribute'>,
  detection: Pick<DetectionConfig, 'audit'>,
  now: () => number = Date.now,
): AuditService {
  const TableName = aws.tables.auditLog;
  let failures = 0;
  const recent = new Map<string, number>();

  return {
    async record(input, opts) {
      try {
        const t = now();
        if (opts?.dedupeSeconds) {
          const cutoff = t - opts.dedupeSeconds * 1000;
          for (const [k, at] of recent) if (at < cutoff) recent.delete(k);
          const key = `${input.actor}|${input.caseId}|${input.action}`;
          if (recent.has(key)) return;
          recent.set(key, t);
        }
        const eventId = crypto.randomUUID();
        const timestamp = new Date(t).toISOString();
        const item = {
          caseId: input.caseId,
          [SORT_KEY]: `${timestamp}#${eventId}`,
          timestamp,
          eventId,
          actor: SAFE_ACTOR.test(input.actor) ? input.actor : 'unknown',
          action: input.action,
          details: sanitizeDetails(input.details),
          [aws.ttlAttribute]: Math.floor(t / 1000) + Math.round(detection.audit.retentionHours * 3600),
        };
        await docs.send(new ddb.PutCommand({ TableName, Item: item }));
      } catch (err) {
        failures++;
        logger.error('audit write failed', { caseId: input.caseId, action: input.action, failures, error: describeError(err) });
      }
    },

    async list(caseId) {
      const items: AuditEntry[] = [];
      let ExclusiveStartKey: Record<string, unknown> | undefined;
      do {
        const res: ddb.QueryCommandOutput = await docs.send(
          new ddb.QueryCommand({
            TableName,
            KeyConditionExpression: 'caseId = :c',
            ExpressionAttributeValues: { ':c': caseId },
            ScanIndexForward: true,
            ConsistentRead: true,
            ExclusiveStartKey,
          }),
        );
        for (const i of res.Items ?? []) {
          items.push({
            caseId: i.caseId as string,
            timestamp: i.timestamp as string,
            eventId: i.eventId as string,
            actor: i.actor as string,
            action: i.action as string,
            details: (i.details ?? {}) as AuditEntry['details'],
            expiresAt: i[aws.ttlAttribute] as number,
          });
        }
        ExclusiveStartKey = res.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return items;
    },

    failureCount: () => failures,
  };
}
