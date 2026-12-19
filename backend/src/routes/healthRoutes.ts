import express = require('express');
import { createHealthController } from '../controllers/healthController';
import type { AuditService } from '../services/auditService';

export function healthRoutes(audit: AuditService): express.Router {
  const router = express.Router();
  router.get('/health', createHealthController(audit).health);
  return router;
}
