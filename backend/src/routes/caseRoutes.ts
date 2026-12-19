import express = require('express');
import rateLimit = require('express-rate-limit');
import type { RequestHandler } from 'express';
import { createCaseController } from '../controllers/caseController';
import type { AuditService } from '../services/auditService';
import type { CaseService } from '../services/caseService';
import type { PortfolioExtractor } from '../services/portfolioService';

export interface CaseRouteOptions {
  coordinatorOnly: RequestHandler;
  audit: AuditService;
  /** Max anonymous Case submissions per IP per minute. */
  parentRateLimitPerMinute: number;
}

export function caseRoutes(cases: CaseService, portfolios: PortfolioExtractor, opts: CaseRouteOptions): express.Router {
  const router = express.Router();
  const c = createCaseController(cases, portfolios, opts.audit);
  const parentLimiter = rateLimit.rateLimit({
    windowMs: 60_000,
    limit: opts.parentRateLimitPerMinute,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests, please wait a moment' } },
  });

  // Parent (anonymous)
  router.post('/cases/extract', parentLimiter, c.extract);
  router.post('/cases', parentLimiter, c.create);

  // Central Coordinator (Cognito sign-in required)
  router.get('/cases', opts.coordinatorOnly, c.list);
  router.get('/cases/:id', opts.coordinatorOnly, c.get);
  router.post('/cases/:id/close', opts.coordinatorOnly, c.close);
  return router;
}
