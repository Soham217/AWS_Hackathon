import express = require('express');
import { createAuditController } from '../controllers/auditController';
import type { RouteDeps } from './index';

/** Central Coordinator only: the audit trail of a Case. */
export function auditRoutes(deps: RouteDeps): express.Router {
  const router = express.Router();
  const c = createAuditController(deps.audit);
  router.get('/cases/:id/audit', deps.coordinatorOnly, c.forCase);
  router.get('/audit', deps.coordinatorOnly, c.byQuery);
  return router;
}