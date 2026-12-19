import express = require('express');
import type { RequestHandler } from 'express';
import { createAlertController } from '../controllers/alertController';
import type { AlertService } from '../services/alertService';
import type { AuditService } from '../services/auditService';
import type { CaseService } from '../services/caseService';

export function alertRoutes(alerts: AlertService, cases: CaseService, opts: { coordinatorOnly: RequestHandler; audit: AuditService }): express.Router {
  const router = express.Router();
  const c = createAlertController(alerts, cases, opts.audit);
  router.get('/cases/:id/alerts', opts.coordinatorOnly, c.listForCase);
  router.get('/alerts', opts.coordinatorOnly, c.listPending);
  return router;
}
