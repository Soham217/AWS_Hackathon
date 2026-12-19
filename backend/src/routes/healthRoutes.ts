import express = require('express');
import { createHealthController } from '../controllers/healthController';
import type { HealthInfo } from '../controllers/healthController';
import type { AuditService } from '../services/auditService';

export function healthRoutes(audit: AuditService, info: HealthInfo = {}): express.Router {
  const router = express.Router();
  router.get('/health', createHealthController(audit, info).health);
  return router;
}
