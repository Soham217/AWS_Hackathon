import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { presign, presignLifetime } from '../utils/presign';
import type { Zone } from '../utils/zones';
import type { AlertLocation } from './alertService';
import type { AnnouncementResult, AnnouncementService } from './announcementService';
import { errorCode } from './auditService';
import type { AuditService } from './auditService';
import type { Case, CaseService } from './caseService';
import { buildConfirmationMessage } from './confirmationMessage';
import type { BuiltMessage } from './confirmationMessage';
import type { DeletionResult, DeletionService } from './deletionService';
import type { Delivery, ParentNotifier, SecurityNotifier } from './notifiers';
import type { VolunteerService } from './volunteerService';

/** What happened to the confirmed annotated frame (kept 24 hours for the email link, ADR 0002). */
export type ConfirmedFrameResult =
  | { status: 'kept'; linkExpiresInSeconds: number }
  | { status: 'failed'; error: string };

/** Whether the volunteer response team got a mission for the confirmed Match Alert. */
export type VolunteerDispatchResult = { status: 'dispatched'; missionId: string } | { status: 'failed'; error: string };

/**
 * Result of every Confirmation output. Each channel is independent, so one failure never hides the others.
 * It carries no personal data beyond what the Central Coordinator already sees.
 */
export interface ConfirmationOutcome {
  emails: { security: Delivery; parent: Delivery };
  announcement: AnnouncementResult;
  confirmedFrame: ConfirmedFrameResult;
  deletion: DeletionResult;
  /** Present when the volunteer response team is configured (tables.volunteers). */
  volunteer?: VolunteerDispatchResult;
}

/**
 * `DecisionService.confirm` records the decision (alert `confirmed`, Case `confirmed`, Drones released by
 * the Case close event) and then calls `onConfirmed` once. The decision is already stored when this runs, so a
 * handler that throws is logged and does not undo or fail the Confirmation.
 */
export interface ConfirmationHandler {
  /** Resolves with the outcome (the real handler) or nothing (a recording or pending handler). */
  onConfirmed(event: { caseId: string; alertId: string }): Promise<ConfirmationOutcome | void>;
}

/** Placeholder used only when a caller builds the app without the real handler. Does nothing. */
export function createPendingConfirmationHandler(): ConfirmationHandler {
  let warned = false;
  return {
    async onConfirmed({ caseId, alertId }) {
      if (!warned) {
        warned = true;
        logger.warn('no ConfirmationHandler wired: Confirmation recorded, but no email, announcement or data deletion runs', { caseId, alertId });
      }
    },
  };
}

export interface ConfirmationDeps {
  docs: ddb.DynamoDBDocumentClient;
  s3: s3.S3Client;
  aws: AwsConfig;
  detection: DetectionConfig;
  cases: CaseService;
  zones: Zone[];
  security: SecurityNotifier;
  parent: ParentNotifier;
  announcements: AnnouncementService;
  deletion: DeletionService;
  /** Optional volunteer response team: a confirmed match is dispatched to the volunteer app. */
  volunteers?: VolunteerService;
  /** Ticket 11: records the outcome of each notification channel (channel and ok/skipped/error only). */
  audit?: AuditService;
  now?: () => Date;
}

interface StoredAlertView {
  annotatedFrameKey: string;
  matchScore: number;
  reasoning?: string;
  attributes?: { name: string; expected: string; observed: string; match: boolean | 'unknown' }[];
  capturedAt?: string;
  location?: AlertLocation | null;
}

export function confirmedFrameKey(caseId: string): string {
  return `confirmed/${caseId}/annotated.jpg`;
}

/** Link lifetime: the configured presigned lifetime, never above 24 hours. */
export function linkSeconds(detection: Pick<DetectionConfig, 'presignedUrlSeconds'>): number {
  return presignLifetime(detection.presignedUrlSeconds);
}

const failed = (err: unknown): { status: 'failed'; error: string } => ({ status: 'failed', error: describeError(err) });

/**
 * The real Confirmation outputs (ticket 10). Order:
 *   1. gather the Case, Portfolio, Match Alert and zone;
 *   2. copy only the confirmed annotated frame to `confirmed/<caseId>/annotated.jpg` and, in parallel,
 *      compose and speak the Hindi announcement (it needs the Portfolio, so it runs before deletion);
 *   3. send the security (SNS) and Parent (SES) emails, independently;
 *   4. delete all Case data (S3 prefix, face collection, rows) and leave a tombstone.
 * Every step reports its own result. Deletion runs even when notifications fail.
 */
export function createConfirmationHandler(deps: ConfirmationDeps): ConfirmationHandler {
  const { aws, detection } = deps;
  const lifetime = linkSeconds(detection);

  async function copyFrame(caseId: string, sourceKey: string): Promise<ConfirmedFrameResult> {
    try {
      const encoded = sourceKey.split('/').map(encodeURIComponent).join('/');
      await deps.s3.send(
        new s3.CopyObjectCommand({ Bucket: aws.bucket, Key: confirmedFrameKey(caseId), CopySource: `${aws.bucket}/${encoded}`, ContentType: 'image/jpeg', MetadataDirective: 'REPLACE' }),
      );
      return { status: 'kept', linkExpiresInSeconds: lifetime };
    } catch (err) {
      return failed(err);
    }
  }

  async function sendSecurity(message: BuiltMessage): Promise<Delivery> {
    try {
      const { messageId } = await deps.security.notify(message);
      return { status: 'sent', messageId };
    } catch (err) {
      return failed(err);
    }
  }

  async function sendParent(c: Case | undefined, message: BuiltMessage): Promise<Delivery> {
    if (!c?.parentEmail) return { status: 'skipped', reason: 'no Parent email on the Case' };
    if (!deps.parent.ready.ok) {
      logger.warn('Parent email skipped', { reason: deps.parent.ready.reason });
      return { status: 'skipped', reason: `skipped: ${deps.parent.ready.reason}` };
    }
    try {
      const { messageId } = await deps.parent.notify(c.parentEmail, message);
      return { status: 'sent', messageId };
    } catch (err) {
      return failed(err);
    }
  }

  /** Channel and ok/skipped/error only. No addresses, message ids, text or links. */
  async function auditNotifications(caseId: string, o: Omit<ConfirmationOutcome, 'deletion'>): Promise<void> {
    const delivery = (d: Delivery) => ({ outcome: d.status === 'sent' ? 'ok' : d.status === 'skipped' ? 'skipped' : 'error', ...(d.status === 'failed' ? { errorCode: errorCode(d.error) } : {}) });
    const rows: Record<string, string>[] = [
      { channel: 'security_email', ...delivery(o.emails.security) },
      { channel: 'parent_email', ...delivery(o.emails.parent) },
      { channel: 'announcement', outcome: o.announcement.status === 'ok' ? 'ok' : 'error', ...(o.announcement.status === 'failed' ? { errorCode: errorCode(o.announcement.error) } : {}) },
      { channel: 'confirmed_frame', outcome: o.confirmedFrame.status === 'kept' ? 'ok' : 'error', ...(o.confirmedFrame.status === 'failed' ? { errorCode: errorCode(o.confirmedFrame.error) } : {}) },
    ];
    if (o.volunteer) {
      rows.push({ channel: 'volunteer_mission', outcome: o.volunteer.status === 'dispatched' ? 'ok' : 'error', ...(o.volunteer.status === 'failed' ? { errorCode: errorCode(o.volunteer.error) } : {}) });
    }
    await Promise.all(rows.map((details) => deps.audit?.record({ caseId, actor: 'system', action: 'notification_sent', details })));
  }

  /**
   * Hands the confirmed match to the volunteer response team. The annotated frame is copied out of the
   * Case prefix first, because the Case data is deleted right after this. Never throws: a failure is one
   * more independent channel result.
   */
  async function dispatchVolunteers(c: Case, alert: StoredAlertView, alertId: string): Promise<VolunteerDispatchResult | undefined> {
    if (!deps.volunteers) return undefined;
    const zone = c.zone ? deps.zones.find((z) => z.id === c.zone) : undefined;
    try {
      const mission = await deps.volunteers.dispatch({
        caseId: c.caseId,
        alertId,
        portfolio: c.portfolio,
        zoneId: c.zone,
        zoneLabel: zone?.label.en,
        zoneLabelHi: zone?.label.hi,
        lastSeen: c.lastSeen,
        matchScore: alert.matchScore,
        reasoning: alert.reasoning ?? '',
        attributes: alert.attributes ?? [],
        sourceFrameKey: alert.annotatedFrameKey,
        location: alert.location ?? null,
        capturedAt: alert.capturedAt,
      });
      return { status: 'dispatched', missionId: mission.missionId };
    } catch (err) {
      logger.error('volunteer dispatch failed', { caseId: c.caseId, alertId, error: describeError(err) });
      return { status: 'failed', error: describeError(err) };
    }
  }

  return {
    async onConfirmed({ caseId, alertId }) {
      const confirmedAt = (deps.now ?? (() => new Date()))();

      // 1. Gather. A failure here is reported on every output that needs the data; deletion still runs.
      let c: Case | undefined;
      let alert: StoredAlertView | undefined;
      let gatherError: string | undefined;
      try {
        c = await deps.cases.get(caseId);
        const res = await deps.docs.send(new ddb.GetCommand({ TableName: aws.tables.matchAlerts, Key: { caseId, alertId }, ConsistentRead: true }));
        alert = res.Item as StoredAlertView | undefined;
        if (!alert) gatherError = 'Match Alert not found';
      } catch (err) {
        gatherError = describeError(err);
      }
      const zone = c?.zone ? deps.zones.find((z) => z.id === c!.zone) : undefined;

      let outcome: Omit<ConfirmationOutcome, 'deletion'>;
      if (!c || !alert) {
        const error = `could not load Case data: ${gatherError ?? 'unknown'}`;
        outcome = {
          emails: { security: { status: 'failed', error }, parent: { status: 'failed', error } },
          announcement: { status: 'failed', stage: 'compose', error },
          confirmedFrame: { status: 'failed', error },
        };
      } else {
        // 2. Frame copy, announcement and volunteer dispatch in parallel.
        const [confirmedFrame, announcement, volunteer] = await Promise.all([
          copyFrame(caseId, alert.annotatedFrameKey),
          deps.announcements
            .announce({ portfolio: c.portfolio, zoneLabelHi: zone?.label.hi })
            .catch((err): AnnouncementResult => ({ status: 'failed', stage: 'compose', error: describeError(err) })),
          dispatchVolunteers(c, alert, alertId),
        ]);

        // 3. Emails, independently. The link is only included when the frame was kept.
        let frameUrl: string | undefined;
        if (confirmedFrame.status === 'kept') {
          try {
            frameUrl = (await presign(deps.s3, new s3.GetObjectCommand({ Bucket: aws.bucket, Key: confirmedFrameKey(caseId) }), { configuredSeconds: detection.presignedUrlSeconds })).url;
          } catch (err) {
            logger.error('could not presign the confirmed frame', { caseId, error: describeError(err) });
          }
        }
        const message = buildConfirmationMessage({
          caseId,
          portfolio: c.portfolio,
          zoneLabel: zone?.label,
          location: alert.location ?? null,
          matchScore: alert.matchScore,
          confirmedAt,
          capturedAt: alert.capturedAt,
          frameUrl,
          frameUrlSeconds: lifetime,
        });
        const [security, parent] = await Promise.all([sendSecurity(message), sendParent(c, message)]);
        outcome = { emails: { security, parent }, announcement, confirmedFrame, ...(volunteer ? { volunteer } : {}) };
      }

      await auditNotifications(caseId, outcome);

      // 4. Deletion, always, after the notifications were attempted.
      let deletion: DeletionResult;
      try {
        deletion = await deps.deletion.deleteCase(caseId, 'confirmed');
      } catch (err) {
        const error = describeError(err);
        deletion = {
          ok: false,
          s3: { status: 'failed', error },
          collection: { status: 'failed', error },
          sightings: { status: 'failed', error },
          matchAlerts: { status: 'failed', error },
          tombstone: { status: 'failed', error },
        };
      }

      logger.info('confirmation outputs done', {
        caseId,
        alertId,
        security: outcome.emails.security.status,
        parent: outcome.emails.parent.status,
        announcement: outcome.announcement.status,
        deletionOk: deletion.ok,
        securityEmailConfigured: Boolean(detection.securityEmail),
      });
      return { ...outcome, deletion };
    },
  };
}
