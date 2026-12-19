import ddb = require('@aws-sdk/lib-dynamodb');
import dynamo = require('@aws-sdk/client-dynamodb');
import type { AwsConfig } from '../utils/config';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import type { AlertStatus } from './alertService';
import type { Case, CaseService } from './caseService';
import type { ConfirmationHandler, ConfirmationOutcome } from './confirmationHandler';

export interface Decision {
  caseId: string;
  alertId: string;
  status: Exclude<AlertStatus, 'pending'>;
  decidedAt: string;
  decidedBy: string;
  /** Ticket 10: result of the Confirmation outputs (emails, announcement, deletion). Only on a confirm response. */
  outcome?: ConfirmationOutcome;
  /** Set instead of outcome when the Confirmation handler itself threw. The Confirmation stands. */
  outcomeError?: string;
}

/** The Central Coordinator's decision on one Match Alert (ticket 09). */
export interface DecisionService {
  /**
   * Alert -> `dismissed`; the Sighting id is added to the Case's `dismissedSightings` (the worker stops
   * scoring it); the Case stays open. Both writes are one DynamoDB transaction.
   */
  dismiss(caseId: string, alertId: string, decidedBy: string): Promise<Decision>;
  /**
   * Alert -> `confirmed`, then the Case -> `confirmed` through the case service (its close event releases
   * the Drones), then `ConfirmationHandler.onConfirmed` (ticket 10 outputs).
   */
  confirm(caseId: string, alertId: string, decidedBy: string): Promise<Decision>;
}

/**
 * 404 unknown Case or alert, 409 Case not open, 409 alert not pending. Pure so the order of checks is unit tested.
 */
export function checkDecidable(c: Pick<Case, 'status'> | undefined, alert: { status: AlertStatus } | undefined): void {
  if (!c) throw new AppError(404, 'case_not_found', 'Case not found');
  // A closed Case has its alert rows deleted (ticket 10), so 'not open' must win over 'alert not found'.
  if (c.status !== 'open') throw new AppError(409, 'case_not_open', 'Case is already closed');
  if (!alert) throw new AppError(404, 'alert_not_found', 'Match Alert not found');
  if (alert.status !== 'pending') throw new AppError(409, 'alert_not_pending', `Match Alert was already ${alert.status}`);
}

export function createDecisionService(
  docs: ddb.DynamoDBDocumentClient,
  aws: AwsConfig,
  cases: CaseService,
  confirmation: ConfirmationHandler,
): DecisionService {
  const alertsTable = aws.tables.matchAlerts;
  const casesTable = aws.tables.cases;

  async function load(caseId: string, alertId: string): Promise<{ alert: { status: AlertStatus; sightingId: string }; case: Case }> {
    const c = await cases.get(caseId); // 404 case_not_found
    const res = await docs.send(new ddb.GetCommand({ TableName: alertsTable, Key: { caseId, alertId }, ConsistentRead: true }));
    const alert = res.Item as { status: AlertStatus; sightingId: string } | undefined;
    checkDecidable(c, alert);
    return { alert: alert!, case: c };
  }

  /** Turns a lost race (a conditional write failed) into the matching 404/409 by re-reading the real state. */
  async function explainConflict(caseId: string, alertId: string): Promise<never> {
    await load(caseId, alertId); // throws the precise 404/409 when the state is now undecidable
    throw new AppError(409, 'conflict', 'The Match Alert was changed by someone else, reload and try again');
  }

  const isConditionFailure = (err: unknown) =>
    err instanceof dynamo.ConditionalCheckFailedException || err instanceof dynamo.TransactionCanceledException;

  const decisionValues = (status: string, decidedBy: string) => ({
    ':status': status,
    ':pending': 'pending',
    ':at': new Date().toISOString(),
    ':by': decidedBy,
  });

  return {
    async dismiss(caseId, alertId, decidedBy) {
      const { alert } = await load(caseId, alertId);
      const values = decisionValues('dismissed', decidedBy);
      try {
        await docs.send(
          new ddb.TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: alertsTable,
                  Key: { caseId, alertId },
                  UpdateExpression: 'SET #s = :status, decidedAt = :at, decidedBy = :by',
                  ConditionExpression: 'attribute_exists(caseId) AND #s = :pending',
                  ExpressionAttributeNames: { '#s': 'status' },
                  ExpressionAttributeValues: values,
                },
              },
              {
                Update: {
                  TableName: casesTable,
                  Key: { caseId },
                  UpdateExpression: 'ADD dismissedSightings :sighting',
                  ConditionExpression: 'attribute_exists(caseId) AND #s = :open',
                  ExpressionAttributeNames: { '#s': 'status' },
                  ExpressionAttributeValues: { ':sighting': new Set([alert.sightingId]), ':open': 'open' },
                },
              },
            ],
          }),
        );
      } catch (err) {
        if (isConditionFailure(err)) return explainConflict(caseId, alertId);
        throw err;
      }
      logger.info('match alert dismissed', { caseId, alertId, by: decidedBy });
      return { caseId, alertId, status: 'dismissed', decidedAt: values[':at'], decidedBy };
    },

    async confirm(caseId, alertId, decidedBy) {
      await load(caseId, alertId);
      const values = decisionValues('confirmed', decidedBy);
      const claim = (from: string, to: string, extra: string) =>
        docs.send(
          new ddb.UpdateCommand({
            TableName: alertsTable,
            Key: { caseId, alertId },
            UpdateExpression: `SET #s = :to${extra}`,
            ConditionExpression: 'attribute_exists(caseId) AND #s = :from',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: {
              ':from': from,
              ':to': to,
              ...(extra ? { ':at': values[':at'], ':by': decidedBy } : {}),
            },
          }),
        );
      try {
        // Exactly one concurrent decision wins this conditional write.
        await claim('pending', 'confirmed', ', decidedAt = :at, decidedBy = :by');
      } catch (err) {
        if (isConditionFailure(err)) return explainConflict(caseId, alertId);
        throw err;
      }

      try {
        await cases.close(caseId, 'confirmed'); // emits the close event: releases the Drones
      } catch (err) {
        // The Case closed (timeout, manual close) after the claim. Undo the claim so no alert says
        // 'confirmed' on a Case that was not.
        await docs
          .send(
            new ddb.UpdateCommand({
              TableName: alertsTable,
              Key: { caseId, alertId },
              UpdateExpression: 'SET #s = :pending REMOVE decidedAt, decidedBy',
              ConditionExpression: '#s = :confirmed',
              ExpressionAttributeNames: { '#s': 'status' },
              ExpressionAttributeValues: { ':pending': 'pending', ':confirmed': 'confirmed' },
            }),
          )
          .catch((e) => logger.error('could not undo alert claim', { caseId, alertId, error: describeError(e) }));
        throw err;
      }

      logger.info('match alert confirmed', { caseId, alertId, by: decidedBy });
      const decision: Decision = { caseId, alertId, status: 'confirmed', decidedAt: values[':at'], decidedBy };
      try {
        const outcome = await confirmation.onConfirmed({ caseId, alertId });
        if (outcome) decision.outcome = outcome;
      } catch (err) {
        logger.error('confirmation handler failed; the decision is recorded', { caseId, alertId, error: describeError(err) });
        decision.outcomeError = describeError(err);
      }
      return decision;
    },
  };
}
