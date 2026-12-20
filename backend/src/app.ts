import express = require('express');
import cors = require('cors');
import type { NextFunction, Request, Response } from 'express';
import { apiRoutes } from './routes';
import { createAlertService } from './services/alertService';
import { createAwsClients } from './services/awsClients';
import { createCaseEvents } from './services/caseEvents';
import { createCaseService } from './services/caseService';
import { createConfirmationHandler } from './services/confirmationHandler';
import { createAuditService } from './services/auditService';
import type { AuditService } from './services/auditService';
import { createAnnouncementService } from './services/announcementService';
import { createDeletionService, registerCaseCleanup } from './services/deletionService';
import { createSesParentNotifier, createSnsSecurityNotifier } from './services/notifiers';
import type { ConfirmationHandler } from './services/confirmationHandler';
import { createDecisionService } from './services/decisionService';
import { createTimeoutService } from './services/timeoutService';
import { FleetSimulator } from './services/fleetSimulator';
import { SimulatedGpsProvider } from './services/gpsProvider';
import { createPhotoService } from './services/photoService';
import { createLlmProvider } from './services/llm';
import { createPortfolioExtractor } from './services/portfolioService';
import { activeTranscriptionProvider, createTranscriptionProvider } from './services/transcriptionFactory';
import type { TranscriptionProvider } from './services/transcriptionProvider';
import { createVolunteerService } from './services/volunteerService';
import { requireCoordinator } from './utils/auth';
import { loadConfig } from './utils/config';
import type { AppConfig } from './utils/config';
import { AppError } from './utils/errors';
import { logger } from './utils/logger';
import { assertZonesMatchSimulation, loadZones } from './utils/zones';

export interface AppOptions {
  config?: AppConfig;
  /** Allowed browser origins. Defaults to CORS_ORIGINS (comma separated) or the Vite + Expo web dev servers. */
  corsOrigins?: string[];
  parentRateLimitPerMinute?: number;
  transcriptionRateLimitPerMinute?: number;
  /** Defaults to Amazon Transcribe (or the not-configured provider when transcription.enabled is false). */
  transcription?: TranscriptionProvider;
  /** Replaces the real Confirmation outputs (ticket 10), for tests. */
  confirmationHandler?: ConfirmationHandler;
  /** Replaces the audit service (tests of the failure counter). */
  audit?: AuditService;
}

/** Request bodies above this size are rejected with 413 before parsing. */
export const MAX_BODY_BYTES = '16kb';

export function createApp(options: AppOptions = {}): express.Express {
  const config = options.config ?? loadConfig();
  const clients = createAwsClients(config.aws.region);
  // Model provider adapter (ADR 0004): nvidia, openrouter or bedrock, chosen by config/detection.json llm.provider.
  const llm = createLlmProvider(config.detection);
  logger.info('model provider', { provider: llm.provider, modelId: llm.modelId });
  const origins = options.corsOrigins ?? (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:8081').split(',').map((s) => s.trim());

  const zones = loadZones();
  assertZonesMatchSimulation(zones, config.simulation);
  const audit = options.audit ?? createAuditService(clients.docs, config.aws, config.detection);
  const caseEvents = createCaseEvents();
  const cases = createCaseService(clients.docs, config.aws, config.detection, caseEvents);
  const gps = new SimulatedGpsProvider(config.simulation);
  const fleet = new FleetSimulator({ gps, flight: gps, docs: clients.docs, aws: config.aws, simulation: config.simulation, cases, events: caseEvents });

  // Ticket 10: Confirmation outputs and data deletion for every Case ending.
  const deletion = createDeletionService({ docs: clients.docs, s3: clients.s3, rekognition: clients.rekognition, audit }, config.aws);
  registerCaseCleanup(caseEvents, deletion);
  // Volunteer response team: one DynamoDB table holds responder profiles and missions.
  const volunteers = config.aws.tables.volunteers
    ? createVolunteerService({ docs: clients.docs, s3: clients.s3, aws: config.aws, detection: config.detection })
    : undefined;
  const confirmationHandler = createConfirmationHandler({
    docs: clients.docs,
    s3: clients.s3,
    aws: config.aws,
    detection: config.detection,
    cases,
    zones,
    security: createSnsSecurityNotifier(clients.sns, config.aws.snsTopicArn),
    parent: createSesParentNotifier(clients.ses, config.detection.notifications.sesSenderEmail),
    announcements: createAnnouncementService(llm, clients.polly, config.aws, config.detection),
    deletion,
    audit,
    volunteers,
  });

  const app = express();
  // Long-lived services, reachable for server.ts (start/stop) and tests.
  app.locals.fleet = fleet;
  app.locals.cases = cases;
  // Ticket 10: caseEvents.onClosed(listener) receives every Case leaving `open` (confirmed, closed_found_elsewhere, timed_out).
  app.locals.caseEvents = caseEvents;
  app.locals.audit = audit;
  app.locals.timeouts = createTimeoutService(cases, config.detection, audit);
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the Fargate load balancer
  app.use(cors({ origin: origins }));
  app.use((req, res, next) => {
    const start = Date.now();
    const route = req.originalUrl.split('?')[0]; // path only: the query string is never logged
    res.on('finish', () => logger.info('request', { method: req.method, path: route, status: res.statusCode, ms: Date.now() - start }));
    next();
  });
  app.use(express.json({ limit: MAX_BODY_BYTES }));

  app.use(
    '/api',
    apiRoutes({
      cases,
      audit,
      portfolios: createPortfolioExtractor(llm),
      llm: { provider: llm.provider, modelId: llm.modelId },
      photos: createPhotoService(clients.s3, config.aws, config.detection),
      alerts: createAlertService(clients.docs, clients.s3, config.aws, config.detection),
      decisions: createDecisionService(clients.docs, config.aws, cases, options.confirmationHandler ?? confirmationHandler),
      zones,
      fleet,
      simulation: config.simulation,
      detection: config.detection,
      coordinatorOnly: requireCoordinator(config.aws.cognito),
      parentRateLimitPerMinute: options.parentRateLimitPerMinute ?? Number(process.env.PARENT_RATE_LIMIT_PER_MINUTE ?? 10),
      transcription: options.transcription ?? createTranscriptionProvider(clients, config.aws, config.detection),
      transcriptionProviderName: activeTranscriptionProvider(config.detection),
      transcriptionRateLimitPerMinute: options.transcriptionRateLimitPerMinute ?? Number(process.env.TRANSCRIPTION_RATE_LIMIT_PER_MINUTE ?? 5),
      volunteers,
      volunteerAccessCode: process.env.VOLUNTEER_ACCESS_CODE ?? 'safehaven-demo',
      volunteerRateLimitPerMinute: Number(process.env.VOLUNTEER_RATE_LIMIT_PER_MINUTE ?? 20),
    }),
  );

  app.use((_req, _res, next) => next(new AppError(404, 'not_found', 'Not found')));
  app.use(errorHandler);
  return app;
}

function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.reason ? { reason: err.reason } : {}) } });
    return;
  }
  const e = err as { type?: string; status?: number };
  if (e.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body too large' } });
    return;
  }
  if (e.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON' } });
    return;
  }
  logger.error('unhandled error', { error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
  res.status(500).json({ error: { code: 'internal_error', message: 'Internal server error' } });
}
