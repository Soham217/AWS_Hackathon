import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';
import { caseIdSchema, parseOrThrow } from '../utils/validation';

/**
 * Central Coordinator only. Reading the audit log is not itself audited (that would make every read write a row).
 * The Case item may already be a tombstone or gone while its audit rows are still there, so the Case is not required to exist.
 */
export function createAuditController(audit: AuditService) {
  return {
    async forCase(req: Request, res: Response) {
      const caseId = parseOrThrow(caseIdSchema, req.params.id, 'case id');
      res.json({ caseId, entries: await audit.list(caseId) });
    },

    async byQuery(req: Request, res: Response) {
      const caseId = parseOrThrow(caseIdSchema, req.query.caseId, 'caseId');
      res.json({ caseId, entries: await audit.list(caseId) });
    },
  };
}