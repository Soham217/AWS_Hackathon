import express = require('express');
import type { RequestHandler } from 'express';
import { createDecisionController } from '../controllers/decisionController';
import type { AuditService } from '../services/auditService';
import type { DecisionService } from '../services/decisionService';

export function decisionRoutes(decisions: DecisionService, opts: { coordinatorOnly: RequestHandler; audit: AuditService }): express.Router {
  const router = express.Router();
  const c = createDecisionController(decisions, opts.audit);
  router.post('/alerts/:caseId/:alertId/dismiss', opts.coordinatorOnly, c.dismiss);
  router.post('/alerts/:caseId/:alertId/confirm', opts.coordinatorOnly, c.confirm);
  return router;
}
