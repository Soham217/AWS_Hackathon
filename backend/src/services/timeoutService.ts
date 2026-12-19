import type { DetectionConfig } from '../utils/config';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import type { AuditService } from './auditService';
import type { Case, CaseService } from './caseService';

/** True when the Case is older than the timeout. Uses `createdAt`, not DynamoDB TTL (which lags by hours). */
export function isExpired(c: Pick<Case, 'createdAt'>, nowMs: number, caseTimeoutMinutes: number): boolean {
  return Date.parse(c.createdAt) + caseTimeoutMinutes * 60_000 <= nowMs;
}

export interface TimeoutService {
  /** Closes every open Case past its timeout as `timed_out` (the close event releases its Drones). Returns the closed ids. */
  runOnce(nowMs?: number): Promise<string[]>;
  /** Starts the periodic check (`timeouts.checkSeconds`). */
  start(): void;
  /** Stops the timer. Safe to call twice. */
  stop(): void;
}

export function createTimeoutService(cases: CaseService, detection: DetectionConfig, audit?: AuditService): TimeoutService {
  let timer: NodeJS.Timeout | undefined;
  let running = false;

  async function runOnce(nowMs = Date.now()): Promise<string[]> {
    const closed: string[] = [];
    for (const c of await cases.listOpen()) {
      if (!isExpired(c, nowMs, detection.caseTimeoutMinutes)) continue;
      try {
        await cases.close(c.caseId, 'timed_out');
        closed.push(c.caseId);
        await audit?.record({ caseId: c.caseId, actor: 'system', action: 'case_timed_out', details: { status: 'timed_out' } });
        logger.info('case timed out', { caseId: c.caseId });
      } catch (err) {
        // Someone closed it between the scan and the close: nothing to do.
        if (!(err instanceof AppError && (err.status === 409 || err.status === 404))) {
          logger.error('timeout close failed', { caseId: c.caseId, error: describeError(err) });
        }
      }
    }
    return closed;
  }

  return {
    runOnce,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        if (running) return; // never overlap two scans
        running = true;
        runOnce()
          .catch((err) => logger.error('timeout check failed', { error: describeError(err) }))
          .finally(() => {
            running = false;
          });
      }, detection.timeouts.checkSeconds * 1000);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
