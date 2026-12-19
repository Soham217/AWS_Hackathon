import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';

export function createHealthController(audit: AuditService) {
  return {
    health(_req: Request, res: Response): void {
      // auditWriteFailures: audit writes that failed since start (best-effort writes, ticket 11). No personal data.
      res.json({ status: 'ok', time: new Date().toISOString(), auditWriteFailures: audit.failureCount() });
    },
  };
}
