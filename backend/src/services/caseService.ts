import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import dynamo = require('@aws-sdk/client-dynamodb');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { AppError } from '../utils/errors';
import { uploadTokenMatches } from '../utils/uploadToken';
import type { CaseEvents } from './caseEvents';
import type { Portfolio } from './portfolioSchema';

export type CaseStatus = 'open' | 'confirmed' | 'closed_found_elsewhere' | 'timed_out';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Case {
  caseId: string;
  status: CaseStatus;
  createdAt: string;
  closedAt?: string;
  language: 'en' | 'hi';
  zone?: string;
  lastSeen?: LatLng;
  parentEmail?: string;
  /** S3 keys of verified reference photos: cases/<caseId>/reference/<n>. */
  photoKeys?: string[];
  /** SHA-256 of the Parent's upload token. Never returned by the API. */
  uploadTokenHash?: string;
  portfolio: Portfolio;
  /** Epoch seconds. DynamoDB TTL deletes the item after this; it is a backstop within the 24h retention limit (ADR 0002). */
  expiresAt: number;
  /** Sighting ids the Central Coordinator dismissed (ticket 09). Stored as a DynamoDB string set; the worker stops scoring them. */
  dismissedSightings?: string[];
}

export interface NewCase {
  portfolio: Portfolio;
  zone?: string;
  lastSeen?: LatLng;
  parentEmail?: string;
  uploadTokenHash?: string;
}

export interface CaseService {
  create(input: NewCase): Promise<Case>;
  /** Parent access: returns the open Case only when the upload token matches. Any failure is 403, so ids cannot be probed. */
  getForParent(caseId: string, uploadToken: string | undefined): Promise<Case>;
  setPhotoKeys(caseId: string, keys: string[]): Promise<void>;
  listOpen(): Promise<Case[]>;
  get(caseId: string): Promise<Case>;
  /** Moves an open Case to a closed status. Dismissing a Match Alert never calls this. */
  close(caseId: string, status: Exclude<CaseStatus, 'open'>): Promise<Case>;
}

/** DynamoDB returns string sets as JS Sets; the API and callers see arrays. */
function fromItem(item: Record<string, unknown>): Case {
  const c = item as unknown as Case & { dismissedSightings?: Set<string> | string[] };
  return c.dismissedSightings instanceof Set ? { ...c, dismissedSightings: [...c.dismissedSightings] } : (c as Case);
}

export function createCaseService(docs: ddb.DynamoDBDocumentClient, aws: AwsConfig, detection: DetectionConfig, events?: CaseEvents): CaseService {
  const TableName = aws.tables.cases;

  async function get(caseId: string): Promise<Case> {
    const res = await docs.send(new ddb.GetCommand({ TableName, Key: { caseId } }));
    if (!res.Item) throw new AppError(404, 'case_not_found', 'Case not found');
    return fromItem(res.Item);
  }

  return {
    async create(input) {
      const now = Date.now();
      const item: Case = {
        caseId: crypto.randomUUID(),
        status: 'open',
        createdAt: new Date(now).toISOString(),
        language: input.portfolio.language,
        zone: input.zone,
        lastSeen: input.lastSeen,
        parentEmail: input.parentEmail,
        uploadTokenHash: input.uploadTokenHash,
        portfolio: input.portfolio,
        expiresAt: Math.floor(now / 1000) + Math.round(detection.caseTimeoutMinutes * 60),
      };
      await docs.send(new ddb.PutCommand({ TableName, Item: item, ConditionExpression: 'attribute_not_exists(caseId)' }));
      events?.emitOpened(item);
      return item;
    },

    async listOpen() {
      const items: Case[] = [];
      let ExclusiveStartKey: Record<string, unknown> | undefined;
      do {
        const res: ddb.ScanCommandOutput = await docs.send(
          new ddb.ScanCommand({
            TableName,
            FilterExpression: '#s = :open',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: { ':open': 'open' },
            ExclusiveStartKey,
          }),
        );
        items.push(...(res.Items ?? []).map(fromItem));
        ExclusiveStartKey = res.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    get,

    async getForParent(caseId, uploadToken) {
      const denied = new AppError(403, 'invalid_upload_token', 'Missing or invalid upload token');
      let found: Case;
      try {
        found = await get(caseId);
      } catch (err) {
        if (err instanceof AppError && err.status === 404) throw denied;
        throw err;
      }
      if (found.status !== 'open' || !uploadTokenMatches(uploadToken, found.uploadTokenHash)) throw denied;
      return found;
    },

    async setPhotoKeys(caseId, keys) {
      await docs.send(
        new ddb.UpdateCommand({
          TableName,
          Key: { caseId },
          UpdateExpression: 'SET photoKeys = :keys',
          ConditionExpression: 'attribute_exists(caseId)',
          ExpressionAttributeValues: { ':keys': keys },
        }),
      );
    },

    async close(caseId, status) {
      try {
        const res = await docs.send(
          new ddb.UpdateCommand({
            TableName,
            Key: { caseId },
            UpdateExpression: 'SET #s = :status, closedAt = :now',
            ConditionExpression: 'attribute_exists(caseId) AND #s = :open',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: { ':status': status, ':now': new Date().toISOString(), ':open': 'open' },
            ReturnValues: 'ALL_NEW',
          }),
        );
        const closed = fromItem(res.Attributes!);
        events?.emitClosed(closed);
        return closed;
      } catch (err) {
        if (err instanceof dynamo.ConditionalCheckFailedException) {
          await get(caseId); // throws 404 if it does not exist
          throw new AppError(409, 'case_not_open', 'Case is already closed');
        }
        throw err;
      }
    },
  };
}

