import type { Case } from './caseService';
import { logger } from '../utils/logger';

type Listener = (c: Case) => void | Promise<void>;

/**
 * Case lifecycle hooks. The case service emits; other services (the fleet simulator, later the
 * worker bridge) subscribe. A failing listener is logged and never fails the request.
 * `opened` fires after a Case is stored. `closed` fires after any move out of `open`
 * (confirmed, closed_found_elsewhere, timed_out); the Case passed in has its new status.
 */
export interface CaseEvents {
  onOpened(listener: Listener): void;
  onClosed(listener: Listener): void;
  emitOpened(c: Case): void;
  emitClosed(c: Case): void;
}

export function createCaseEvents(): CaseEvents {
  const opened: Listener[] = [];
  const closed: Listener[] = [];
  const run = (event: string, listeners: Listener[], c: Case) => {
    for (const l of listeners) {
      try {
        Promise.resolve(l(c)).catch((err) => logger.error('case event listener failed', { event, error: String(err) }));
      } catch (err) {
        logger.error('case event listener failed', { event, error: String(err) });
      }
    }
  };
  return {
    onOpened: (l) => void opened.push(l),
    onClosed: (l) => void closed.push(l),
    emitOpened: (c) => run('opened', opened, c),
    emitClosed: (c) => run('closed', closed, c),
  };
}
