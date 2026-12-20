import express = require('express');
import type { RequestHandler } from 'express';
import type { AlertService } from '../services/alertService';
import type { AuditService } from '../services/auditService';
import type { CaseService } from '../services/caseService';
import type { DecisionService } from '../services/decisionService';
import type { FleetSimulator } from '../services/fleetSimulator';
import type { LlmInfo } from '../services/llm';
import type { PhotoService } from '../services/photoService';
import type { PortfolioExtractor } from '../services/portfolioService';
import type { TranscriptionProvider } from '../services/transcriptionProvider';
import type { VolunteerService } from '../services/volunteerService';
import type { SimulationConfig, DetectionConfig } from '../utils/config';
import type { Zone } from '../utils/zones';
import { alertRoutes } from './alertRoutes';
import { auditRoutes } from './auditRoutes';
import { caseRoutes } from './caseRoutes';
import { droneRoutes } from './droneRoutes';
import { droneFeedRoutes } from './droneFeedRoutes';
import { decisionRoutes } from './decisionRoutes';
import { healthRoutes } from './healthRoutes';
import { parentIntakeRoutes } from './parentIntakeRoutes';
import { transcriptionRoutes } from './transcriptionRoutes';
import { volunteerRoutes } from './volunteerRoutes';

export interface RouteDeps {
  cases: CaseService;
  portfolios: PortfolioExtractor;
  photos: PhotoService;
  alerts: AlertService;
  audit: AuditService;
  decisions: DecisionService;
  zones: Zone[];
  /** Which model provider and model are in use (shown by GET /api/health). */
  llm: LlmInfo;
  fleet: FleetSimulator;
  simulation: SimulationConfig;
  detection: DetectionConfig;
  coordinatorOnly: RequestHandler;
  parentRateLimitPerMinute: number;
  transcription: TranscriptionProvider;
  /** Reported by GET /api/health: 'local-whisper', 'amazon-transcribe', 'none' or 'disabled'. */
  transcriptionProviderName?: string;
  /** Ticket 12: stricter limit on creating and starting voice transcriptions (per IP). */
  transcriptionRateLimitPerMinute: number;
  /** Volunteer response team (only when config/aws.json tables.volunteers is set). */
  volunteers?: VolunteerService;
  volunteerAccessCode?: string;
  volunteerRateLimitPerMinute?: number;
}

/** Mounted at /api. Later tickets add one router file per feature and register it here. */
export function apiRoutes(deps: RouteDeps): express.Router {
  const router = express.Router();
  router.use(healthRoutes(deps.audit, { llm: deps.llm, transcriptionProvider: deps.transcriptionProviderName }));
  router.use(auditRoutes(deps));
  router.use(alertRoutes(deps.alerts, deps.cases, deps));
  router.use(decisionRoutes(deps.decisions, deps));
  router.use(caseRoutes(deps.cases, deps.portfolios, deps));
  router.use(parentIntakeRoutes(deps));
  router.use(droneRoutes(deps));
  router.use(droneFeedRoutes({ coordinatorOnly: deps.coordinatorOnly, detection: deps.detection }));
  router.use(transcriptionRoutes(deps));
  if (deps.volunteers) {
    router.use(
      volunteerRoutes(deps.volunteers, {
        coordinatorOnly: deps.coordinatorOnly,
        audit: deps.audit,
        zones: deps.zones,
        venueName: deps.simulation.venue.name,
        accessCode: deps.volunteerAccessCode ?? 'safehaven-demo',
        rateLimitPerMinute: deps.volunteerRateLimitPerMinute ?? 20,
      }),
    );
  }
  return router;
}
