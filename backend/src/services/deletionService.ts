import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import rekognition = require('@aws-sdk/client-rekognition');
import type { AwsConfig } from '../utils/config';
import { describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { errorCode } from './auditService';
import type { AuditService } from './auditService';
import type { CaseEvents } from './caseEvents';
import type { CaseStatus } from './caseService';

export type EndedStatus = Exclude<CaseStatus, 'open'>;

/** What the Case item keeps once its data is gone. Contains no personal data. */
export interface Tombstone {
  caseId: string;
  status: EndedStatus;
  /** Set for `confirmed` Cases. */
  confirmedAt?: string;
  /** Set for the other endings. */
  closedAt?: string;
  /** Epoch seconds, the DynamoDB TTL: now + 24 hours. */
  expiresAt: number;
}

export interface DeletionResult {
  /** True only when every step succeeded. */
  ok: boolean;
  s3: { status: 'ok'; deletedObjects: number } | { status: 'failed'; error: string };
  collection: { status: 'ok'; deleted: boolean } | { status: 'failed'; error: string };
  sightings: { status: 'ok'; deletedRows: number } | { status: 'failed'; error: string };
  matchAlerts: { status: 'ok'; deletedRows: number } | { status: 'failed'; error: string };
  tombstone: { status: 'ok' } | { status: 'skipped'; reason: string } | { status: 'failed'; error: string };
}

export interface DeletionService {
  /**
   * Deletes everything stored for a Case that has left `open`: S3 `cases/<caseId>/`, the Rekognition
   * collection, the Case's sightings and match-alert rows; then reduces the Case item to a tombstone.
   * Idempotent: running it again on a deleted Case succeeds and changes nothing. Steps are independent;
   * a failing step is reported and the others still run. The audit log table is not touched.
   * Throws (deleting nothing) when the Case is still open.
   */
  deleteCase(caseId: string, status: EndedStatus): Promise<DeletionResult>;
}

export interface DeletionDeps {
  docs: ddb.DynamoDBDocumentClient;
  s3: s3.S3Client;
  rekognition: rekognition.RekognitionClient;
  /** Ticket 11: records the per-step outcome of every deletion. The audit rows themselves are never deleted here. */
  audit?: AuditService;
}

export interface DeletionOptions {
  /** ListObjectsV2 page size (S3 allows up to 1000). Tests lower it to exercise pagination. */
  listPageSize?: number;
  now?: () => number;
}

const DAY_SECONDS = 24 * 60 * 60;

/** Per-step outcome for the audit log: statuses and error codes only. */
function auditSteps(r: DeletionResult, endedAs: EndedStatus): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = { ok: r.ok, endedAs };
  for (const name of ['s3', 'collection', 'sightings', 'matchAlerts', 'tombstone'] as const) {
    const step = r[name];
    out[name] = step.status;
    if (step.status === 'failed') out[`Error`] = errorCode(step.error);
  }
  return out;
}

export function createDeletionService(deps: DeletionDeps, aws: AwsConfig, options: DeletionOptions = {}): DeletionService {
  const pageSize = options.listPageSize ?? 1000;
  const now = options.now ?? Date.now;

  async function deleteS3Prefix(caseId: string): Promise<number> {
    const Prefix = `cases/${caseId}/`;
    let deleted = 0;
    let ContinuationToken: string | undefined;
    do {
      const page: s3.ListObjectsV2CommandOutput = await deps.s3.send(
        new s3.ListObjectsV2Command({ Bucket: aws.bucket, Prefix, MaxKeys: pageSize, ContinuationToken }),
      );
      const keys = (page.Contents ?? []).map((o) => o.Key!).filter(Boolean);
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        const res = await deps.s3.send(
          new s3.DeleteObjectsCommand({ Bucket: aws.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        );
        if (res.Errors?.length) {
          const e = res.Errors[0];
          throw new Error(`S3 DeleteObjects failed for ${res.Errors.length} object(s): ${e.Code}: ${e.Message}`);
        }
        deleted += batch.length;
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return deleted;
  }

  async function deleteCollection(caseId: string): Promise<boolean> {
    try {
      await deps.rekognition.send(new rekognition.DeleteCollectionCommand({ CollectionId: `${aws.rekognitionCollectionPrefix}${caseId}` }));
      return true;
    } catch (err) {
      if (err instanceof rekognition.ResourceNotFoundException) return false;
      throw err;
    }
  }

  /** Paginated Query of one Case's rows, then BatchWrite deletes in groups of 25 with retry of unprocessed items. */
  async function deleteRows(table: string, sortKey: string, caseId: string): Promise<number> {
    let deleted = 0;
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const page: ddb.QueryCommandOutput = await deps.docs.send(
        new ddb.QueryCommand({
          TableName: table,
          KeyConditionExpression: 'caseId = :c',
          ExpressionAttributeValues: { ':c': caseId },
          ProjectionExpression: 'caseId, #sk',
          ExpressionAttributeNames: { '#sk': sortKey },
          ExclusiveStartKey,
        }),
      );
      const keys = (page.Items ?? []).map((i) => ({ caseId, [sortKey]: i[sortKey] as string }));
      for (let i = 0; i < keys.length; i += 25) {
        let pending: Record<string, unknown>[] = keys.slice(i, i + 25);
        for (let attempt = 0; pending.length > 0; attempt++) {
          if (attempt > 6) throw new Error(`DynamoDB BatchWrite left ${pending.length} unprocessed item(s) in ${table}`);
          if (attempt > 0) await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
          const res: ddb.BatchWriteCommandOutput = await deps.docs.send(
            new ddb.BatchWriteCommand({ RequestItems: { [table]: pending.map((Key) => ({ DeleteRequest: { Key } })) } }),
          );
          pending = (res.UnprocessedItems?.[table] ?? []).map((r) => r.DeleteRequest!.Key as Record<string, unknown>);
        }
        deleted += Math.min(25, keys.length - i);
      }
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return deleted;
  }

  /**
   * Replaces the Case item with a tombstone. Refuses to touch an `open` Case, and keeps the original
   * confirmation/close time when the item is already a tombstone (idempotent retry).
   */
  async function writeTombstone(caseId: string, status: EndedStatus): Promise<{ status: 'ok' } | { status: 'skipped'; reason: string }> {
    const existing = await deps.docs.send(new ddb.GetCommand({ TableName: aws.tables.cases, Key: { caseId }, ConsistentRead: true }));
    const item = existing.Item as { status?: string; closedAt?: string; confirmedAt?: string } | undefined;
    if (!item) return { status: 'skipped', reason: 'Case item no longer exists' };
    if (item.status === 'open') return { status: 'skipped', reason: 'Case is open; nothing is deleted for an open Case' };
    const endedAt = item.confirmedAt ?? item.closedAt ?? new Date(now()).toISOString();
    const tombstone: Tombstone = {
      caseId,
      status,
      ...(status === 'confirmed' ? { confirmedAt: endedAt } : { closedAt: endedAt }),
      expiresAt: Math.floor(now() / 1000) + DAY_SECONDS,
    };
    try {
      await deps.docs.send(
        new ddb.PutCommand({
          TableName: aws.tables.cases,
          Item: tombstone,
          ConditionExpression: 'attribute_exists(caseId) AND #s <> :open',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':open': 'open' },
        }),
      );
    } catch (err) {
      if ((err as Error).name === 'ConditionalCheckFailedException') return { status: 'skipped', reason: 'Case changed while deleting' };
      throw err;
    }
    return { status: 'ok' };
  }

  async function step<T, R>(run: () => Promise<T>, ok: (v: T) => R): Promise<R | { status: 'failed'; error: string }> {
    try {
      return ok(await run());
    } catch (err) {
      return { status: 'failed', error: describeError(err) };
    }
  }

  return {
    async deleteCase(caseId, status) {
      // Safety: an open Case is still being searched for. Callers delete only after the Case left open.
      const current = await deps.docs.send(new ddb.GetCommand({ TableName: aws.tables.cases, Key: { caseId }, ConsistentRead: true }));
      const item = current.Item as { status?: string; faceCollectionId?: string | null } | undefined;
      if (item?.status === 'open') {
        throw new Error('refusing to delete the data of an open Case');
      }
      // No faceCollectionId: the worker never created a Rekognition collection (no photo, or the self-hosted
      // recognition API was used), so there is nothing to delete and no Rekognition call is made.
      const hasCollection = Boolean(item?.faceCollectionId);
      const [s3r, collection, sightings, matchAlerts] = await Promise.all([
        step(() => deleteS3Prefix(caseId), (n) => ({ status: 'ok' as const, deletedObjects: n })),
        step(() => (hasCollection ? deleteCollection(caseId) : Promise.resolve(false)), (d) => ({ status: 'ok' as const, deleted: d })),
        step(() => deleteRows(aws.tables.sightings, 'sightingId', caseId), (n) => ({ status: 'ok' as const, deletedRows: n })),
        step(() => deleteRows(aws.tables.matchAlerts, 'alertId', caseId), (n) => ({ status: 'ok' as const, deletedRows: n })),
      ]);
      const tombstone = await step(() => writeTombstone(caseId, status), (r) => r);
      const result: DeletionResult = {
        ok: [s3r, collection, sightings, matchAlerts, tombstone].every((r) => r.status !== 'failed'),
        s3: s3r,
        collection,
        sightings,
        matchAlerts,
        tombstone,
      };
      await deps.audit?.record({ caseId, actor: 'system', action: 'case_data_deleted', details: auditSteps(result, status) });
      if (result.ok) logger.info('case data deleted', { caseId, status });
      else logger.error('case data deletion incomplete', { caseId, status, result });
      return result;
    },
  };
}

/**
 * Deletes the data of every Case that ends without a Confirmation (closed_found_elsewhere, timed_out).
 * Confirmation deletes through the ConfirmationHandler, after the notifications, so it is skipped here.
 * These endings send no notifications and keep no frame.
 */
export function registerCaseCleanup(events: CaseEvents, deletion: DeletionService): void {
  events.onClosed(async (c) => {
    if (c.status === 'confirmed') return;
    await deletion.deleteCase(c.caseId, c.status as EndedStatus);
  });
}
