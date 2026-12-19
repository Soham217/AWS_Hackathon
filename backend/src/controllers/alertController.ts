import type { Request, Response } from 'express';
import type { AlertService } from '../services/alertService';
import type { AuditService } from '../services/auditService';
import type { CaseService } from '../services/caseService';
import { caseIdSchema, parseOrThrow } from '../utils/validation';

export function createAlertController(alerts: AlertService, cases: CaseService, audit: AuditService) {
  return {
    /** Central Coordinator. Alerts of one Case, ranked by Match Score. 404 if the Case does not exist. */
    async listForCase(req: Request, res: Response) {
      const id = parseOrThrow(caseIdSchema, req.params.id, 'case id');
      await cases.get(id);
      const list = await alerts.listForCase(id);
      await audit.record({ caseId: id, actor: String(res.locals.coordinator), action: 'alerts_listed', details: { count: list.length } });
      res.json({ alerts: list });
    },

    /** Central Coordinator. Pending alerts across all open Cases, ranked by Match Score. */
    async listPending(req: Request, res: Response) {
      const open = await cases.listOpen();
      const list = await alerts.listPending(open.map((c) => c.caseId), { includeDecided: req.query.includeDecided === 'true' });
      // The console polls this queue: one audit entry per Case shown, at most once a minute per coordinator.
      const shown = [...new Set(list.map((a) => a.caseId))];
      await Promise.all(shown.map((caseId) => audit.record({ caseId, actor: String(res.locals.coordinator), action: 'alerts_listed', details: { via: 'queue' } }, { dedupeSeconds: 60 })));
      res.json({ alerts: list });
    },
  };
}
