import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';
import type { VolunteerMission, VolunteerProfile, VolunteerService } from '../services/volunteerService';
import { accessCodeMatches } from '../services/volunteerService';
import type { Zone } from '../utils/zones';
import { AppError } from '../utils/errors';
import {
  demoMissionSchema,
  missionIdSchema,
  missionStatusSchema,
  parseOrThrow,
  volunteerProfilePatchSchema,
  volunteerSessionSchema,
} from '../utils/validation';

export interface VolunteerControllerDeps {
  volunteers: VolunteerService;
  zones: Zone[];
  venueName: string;
  /** Venue code the responder types once; from VOLUNTEER_ACCESS_CODE. */
  accessCode: string;
  audit: AuditService;
}

const volunteer = (res: Response): VolunteerProfile => res.locals.volunteer as VolunteerProfile;
const coordinator = (res: Response): string => String(res.locals.coordinator);

export function createVolunteerController(deps: VolunteerControllerDeps) {
  const { volunteers, zones, audit } = deps;

  async function auditMission(caseId: string, actor: string, action: string, details: Record<string, string | number | boolean> = {}): Promise<void> {
    // Demo missions have no real Case; the audit table is keyed by case id.
    if (caseId.startsWith('demo-')) return;
    await audit.record({ caseId, actor, action, details });
  }

  const presentMany = (items: VolunteerMission[]) => Promise.all(items.map((m) => volunteers.present(m)));

  return {
    /** Public (rate-limited): exchange the venue code + identity for a volunteer bearer token. */
    async session(req: Request, res: Response) {
      const body = parseOrThrow(volunteerSessionSchema, req.body, 'volunteer session');
      if (!accessCodeMatches(deps.accessCode, body.accessCode)) {
        throw new AppError(401, 'invalid_access_code', 'That venue code is not valid');
      }
      const { volunteer: profile, token } = await volunteers.register({ name: body.name, phone: body.phone, role: body.role });
      res.status(201).json({ token, volunteer: profile });
    },

    /** Volunteer: the signed-in responder. */
    async me(_req: Request, res: Response) {
      res.json({ volunteer: volunteer(res) });
    },

    /** Volunteer: availability and last known position (the app sends it with every status update too). */
    async updateMe(req: Request, res: Response) {
      const patch = parseOrThrow(volunteerProfilePatchSchema, req.body, 'volunteer profile');
      const profile = await volunteers.updateProfile(volunteer(res).volunteerId, patch);
      res.json({ volunteer: profile });
    },

    /** Volunteer: the venue geometry for the in-app map (no Case data). */
    async venue(_req: Request, res: Response) {
      res.json({
        venue: deps.venueName,
        zones: zones.map((z) => ({ id: z.id, label: z.label, center: z.center, bounds: z.bounds })),
        // The first zone is the main gate in the shipped configuration; it is the reunification point.
        reunificationPoint: zones[0] ? { zoneId: zones[0].id, label: zones[0].label, ...zones[0].center } : undefined,
      });
    },

    /** Volunteer: active missions (broadcast to the whole response team; first to accept wins). */
    async listMissions(req: Request, res: Response) {
      const me = volunteer(res);
      const includeEnded = req.query.includeEnded === 'true';
      const missions = await volunteers.listMissions({ includeEnded });
      // Ended missions are personal history: a responder only sees the ones they handled.
      const visible = includeEnded ? missions.filter((m) => m.claimedBy?.volunteerId === me.volunteerId) : missions;
      res.json({ missions: await presentMany(visible) });
    },

    /** Volunteer: one mission with its full evidence. */
    async getMission(req: Request, res: Response) {
      const id = parseOrThrow(missionIdSchema, req.params.id, 'mission id');
      const mission = await volunteers.getMission(id);
      res.json({ mission: await volunteers.present(mission) });
    },

    /** Volunteer: accept a dispatched mission. 409 when another responder won the race. */
    async claim(req: Request, res: Response) {
      const id = parseOrThrow(missionIdSchema, req.params.id, 'mission id');
      const me = volunteer(res);
      const mission = await volunteers.claim(id, me);
      await auditMission(mission.caseId, me.name, 'volunteer_mission_claimed', { missionId: id });
      res.json({ mission: await volunteers.present(mission) });
    },

    /** Volunteer: move the mission along (en route, arrived, searching, found, reuniting, reunited). */
    async advance(req: Request, res: Response) {
      const id = parseOrThrow(missionIdSchema, req.params.id, 'mission id');
      const body = parseOrThrow(missionStatusSchema, req.body, 'mission status');
      const me = volunteer(res);
      const mission = await volunteers.advance(id, me, body.status, { note: body.note, location: body.location });
      await auditMission(mission.caseId, me.name, `volunteer_mission_${body.status}`, { missionId: id });
      res.json({ mission: await volunteers.present(mission) });
    },

    /** Central Coordinator: the whole response board, including ended missions. */
    async listAll(_req: Request, res: Response) {
      const missions = await volunteers.listMissions({ includeEnded: true });
      res.json({ missions: await presentMany(missions) });
    },

    /** Central Coordinator: the registered responders. */
    async listVolunteers(_req: Request, res: Response) {
      res.json({ volunteers: await volunteers.listVolunteers() });
    },

    /** Central Coordinator: stop a mission (for example when the child was found elsewhere). */
    async cancel(req: Request, res: Response) {
      const id = parseOrThrow(missionIdSchema, req.params.id, 'mission id');
      const mission = await volunteers.getMission(id);
      const cancelled = await volunteers.cancel(id, coordinator(res), 'Cancelled by the Central Coordinator');
      await auditMission(mission.caseId, coordinator(res), 'volunteer_mission_cancelled', { missionId: id });
      res.json({ mission: await volunteers.present(cancelled) });
    },

    /**
     * Central Coordinator: seed a mission without a real Match Alert (the model providers are blocked,
     * so a live match cannot always be produced during a demo). Clearly marked `demo` in the payload.
     */
    async demo(req: Request, res: Response) {
      const body = parseOrThrow(demoMissionSchema, req.body ?? {}, 'demo mission');
      const zone = zones.find((z) => z.id === body.zoneId) ?? zones[0];
      const mission = await volunteers.createDemoMission(
        zone ? { zoneId: zone.id, zoneLabel: zone.label.en, zoneLabelHi: zone.label.hi, center: zone.center } : {},
      );
      res.status(201).json({ mission: await volunteers.present(mission) });
    },
  };
}
