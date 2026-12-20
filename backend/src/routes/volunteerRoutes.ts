import express = require('express');
import rateLimit = require('express-rate-limit');
import type { RequestHandler } from 'express';
import { createVolunteerController } from '../controllers/volunteerController';
import type { AuditService } from '../services/auditService';
import type { VolunteerService } from '../services/volunteerService';
import { requireVolunteer } from '../utils/auth';
import type { Zone } from '../utils/zones';

export interface VolunteerRouteOptions {
  coordinatorOnly: RequestHandler;
  audit: AuditService;
  zones: Zone[];
  venueName: string;
  accessCode: string;
  /** Max session requests per IP per minute. */
  rateLimitPerMinute: number;
}

export function volunteerRoutes(volunteers: VolunteerService, opts: VolunteerRouteOptions): express.Router {
  const router = express.Router();
  const c = createVolunteerController({
    volunteers,
    zones: opts.zones,
    venueName: opts.venueName,
    accessCode: opts.accessCode,
    audit: opts.audit,
  });
  const volunteerOnly = requireVolunteer(volunteers);
  const sessionLimiter = rateLimit.rateLimit({
    windowMs: 60_000,
    limit: opts.rateLimitPerMinute,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests, please wait a moment' } },
  });

  // Volunteer app (bearer token from /volunteers/session)
  router.post('/volunteers/session', sessionLimiter, c.session);
  router.get('/volunteers/me', volunteerOnly, c.me);
  router.patch('/volunteers/me', volunteerOnly, c.updateMe);
  router.get('/volunteer/venue', volunteerOnly, c.venue);
  router.get('/volunteer/missions', volunteerOnly, c.listMissions);
  router.get('/volunteer/missions/:id', volunteerOnly, c.getMission);
  router.post('/volunteer/missions/:id/claim', volunteerOnly, c.claim);
  router.post('/volunteer/missions/:id/status', volunteerOnly, c.advance);

  // Central Coordinator console
  router.get('/volunteers', opts.coordinatorOnly, c.listVolunteers);
  router.get('/volunteer-missions', opts.coordinatorOnly, c.listAll);
  router.post('/volunteer-missions/demo', opts.coordinatorOnly, c.demo);
  router.post('/volunteer-missions/:id/cancel', opts.coordinatorOnly, c.cancel);
  return router;
}
