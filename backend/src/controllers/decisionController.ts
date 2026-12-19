import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';
import type { DecisionService } from '../services/decisionService';
import { alertIdSchema, caseIdSchema, parseOrThrow } from '../utils/validation';

export function createDecisionController(decisions: DecisionService, audit: AuditService) {
  const ids = (req: Request) => ({
    caseId: parseOrThrow(caseIdSchema, req.params.caseId, 'case id'),
    alertId: parseOrThrow(alertIdSchema, req.params.alertId, 'alert id'),
  });
  const who = (res: Response) => String(res.locals.coordinator);

  return {
    /** Central Coordinator. Dismisses a pending Match Alert; the Case stays open. */
    async dismiss(req: Request, res: Response) {
      const { caseId, alertId } = ids(req);
      const decision = await decisions.dismiss(caseId, alertId, who(res));
      await audit.record({ caseId, actor: who(res), action: 'alert_dismissed', details: { alertId } });
      res.json(decision);
    },

    /** Central Coordinator. Confirms a pending Match Alert and closes the Case as confirmed. */
    async confirm(req: Request, res: Response) {
      const { caseId, alertId } = ids(req);
      const decision = await decisions.confirm(caseId, alertId, who(res));
      await audit.record({ caseId, actor: who(res), action: 'alert_confirmed', details: { alertId } });
      res.json(decision);
    },
  };
}
