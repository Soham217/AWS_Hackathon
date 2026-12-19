import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { presign } from '../utils/presign';

export type AlertStatus = 'pending' | 'confirmed' | 'dismissed';

/** Estimated ground location written by the worker (worker/safehaven_worker/store.py). */
export interface AlertLocation {
  lat: number;
  lng: number;
  errorRadiusMeters: number;
  droneId: string;
  droneAltitudeMeters: number;
  estimatedAt: string;
}

export interface AttributeReasoning {
  name: string;
  expected: string;
  observed: string;
  match: boolean | 'unknown';
}

/** Item written by the Python worker (worker/safehaven_worker/store.py) into safehaven-match-alerts. */
interface StoredAlert {
  caseId: string;
  alertId: string;
  sightingId: string;
  matchScore: number;
  signals: { descriptionScore: number; faceSimilarity: number | null; faceUsed: boolean };
  reasoning: string;
  attributes: AttributeReasoning[];
  annotatedFrameKey: string;
  frameKey: string;
  videoTimestampSeconds: number;
  box?: { left: number; top: number; width: number; height: number };
  /** Ticket 08: estimated ground location of the Candidate, or null with locationReason. */
  location?: AlertLocation | null;
  locationReason?: string;
  capturedAt?: string;
  createdAt: string;
  status: AlertStatus;
  /** Set by ticket 09 when the Central Coordinator confirms or dismisses. */
  decidedAt?: string;
  decidedBy?: string;
  expiresAt: number;
}

/** What the Central Coordinator endpoints return. S3 keys stay server-side; the frame is a short-lived link. */
export interface MatchAlert {
  caseId: string;
  alertId: string;
  sightingId: string;
  matchScore: number;
  signals: StoredAlert['signals'];
  reasoning: string;
  attributes: AttributeReasoning[];
  annotatedFrameUrl: string;
  annotatedFrameUrlExpiresInSeconds: number;
  videoTimestampSeconds: number;
  box?: StoredAlert['box'];
  /** Ticket 08: estimated ground location of the Candidate, or null with locationReason. */
  location?: AlertLocation | null;
  locationReason?: string;
  capturedAt?: string;
  createdAt: string;
  status: AlertStatus;
  decidedAt?: string;
  decidedBy?: string;
}

export interface AlertService {
  /** All Match Alerts of one Case (any status), ranked by matchScore descending. */
  listForCase(caseId: string): Promise<MatchAlert[]>;
  /** Pending Match Alerts of the given open Cases, ranked by matchScore descending. */
  listPending(openCaseIds: string[], opts?: { includeDecided?: boolean }): Promise<MatchAlert[]>;
}

export function rankAlerts<T extends { matchScore: number; createdAt: string }>(alerts: T[]): T[] {
  return [...alerts].sort((a, b) => b.matchScore - a.matchScore || b.createdAt.localeCompare(a.createdAt));
}

export function createAlertService(
  docs: ddb.DynamoDBDocumentClient,
  client: s3.S3Client,
  aws: AwsConfig,
  detection: DetectionConfig,
): AlertService {
  const TableName = aws.tables.matchAlerts;

  async function query(caseId: string): Promise<StoredAlert[]> {
    const items: StoredAlert[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const res: ddb.QueryCommandOutput = await docs.send(
        new ddb.QueryCommand({
          TableName,
          KeyConditionExpression: 'caseId = :c',
          ExpressionAttributeValues: { ':c': caseId },
          ExclusiveStartKey,
        }),
      );
      items.push(...((res.Items ?? []) as StoredAlert[]));
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async function present(a: StoredAlert): Promise<MatchAlert> {
    const { url, expiresInSeconds } = await presign(client, new s3.GetObjectCommand({ Bucket: aws.bucket, Key: a.annotatedFrameKey }), {
      configuredSeconds: detection.presignedUrlSeconds,
    });
    return {
      caseId: a.caseId,
      alertId: a.alertId,
      sightingId: a.sightingId,
      matchScore: a.matchScore,
      signals: a.signals,
      reasoning: a.reasoning,
      attributes: a.attributes,
      annotatedFrameUrl: url,
      annotatedFrameUrlExpiresInSeconds: expiresInSeconds,
      videoTimestampSeconds: a.videoTimestampSeconds,
      box: a.box,
      capturedAt: a.capturedAt,
      location: a.location ?? null,
      ...(a.locationReason ? { locationReason: a.locationReason } : {}),
      createdAt: a.createdAt,
      status: a.status,
      decidedAt: a.decidedAt,
      decidedBy: a.decidedBy,
    };
  }

  return {
    async listForCase(caseId) {
      return Promise.all(rankAlerts(await query(caseId)).map(present));
    },

    async listPending(openCaseIds, opts) {
      const perCase = await Promise.all(openCaseIds.map(query));
      const all = perCase.flat();
      const pending = rankAlerts(all.filter((a) => a.status === 'pending'));
      // includeDecided: the console also shows this session's confirmed/dismissed alerts, greyed, after the pending ones.
      const decided = opts?.includeDecided ? rankAlerts(all.filter((a) => a.status !== 'pending')) : [];
      return Promise.all([...pending, ...decided].map(present));
    },
  };
}
