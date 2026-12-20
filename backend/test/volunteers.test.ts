import { afterAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import { createAwsClients } from '../src/services/awsClients';
import { accessCodeMatches, createVolunteerService, NEXT_STATUS, tokenId } from '../src/services/volunteerService';
import type { Portfolio } from '../src/services/portfolioSchema';
import { config, docs } from './helpers';

/**
 * Volunteer response team against the real DynamoDB table and S3 bucket: registration, mission dispatch
 * with the frame copied out of the Case prefix, claim races, the status transitions and expiry filtering.
 */
const clients = createAwsClients(config.aws.region);
const TableName = config.aws.tables.volunteers!;
const service = createVolunteerService({ docs, s3: clients.s3, aws: config.aws, detection: config.detection });
const createdKeys: { pk: string; sk: string }[] = [];
const createdObjects: string[] = [];

const track = (pk: string, sk: string) => createdKeys.push({ pk, sk });

afterAll(async () => {
  for (const Key of createdKeys) await docs.send(new ddb.DeleteCommand({ TableName, Key }));
  if (createdObjects.length) {
    await clients.s3.send(new s3.DeleteObjectsCommand({ Bucket: config.aws.bucket, Delete: { Objects: createdObjects.map((Key) => ({ Key })), Quiet: true } }));
  }
});

const portfolio: Portfolio = {
  language: 'en',
  clothing: [{ item: 'puffer jacket', colour: 'red' }],
  jacketColour: 'red',
  backpack: { present: true, colour: 'yellow' },
  heightCue: 'about 4 feet',
  approximateAge: '7 years',
  hair: 'black',
  otherDetails: ['toy elephant'],
  originalText: 'volunteer test child',
};

describe('volunteer pure rules', () => {
  it('compares access codes in constant time and only accepts the exact one', () => {
    expect(accessCodeMatches('safehaven-demo', 'safehaven-demo')).toBe(true);
    expect(accessCodeMatches('safehaven-demo', 'safehaven-dem0')).toBe(false);
    expect(accessCodeMatches('safehaven-demo', '')).toBe(false);
  });

  it('stores only a hash of the token', () => {
    expect(tokenId('a-token')).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenId('a-token')).toBe(tokenId('a-token'));
    expect(tokenId('a-token')).not.toBe(tokenId('another-token'));
  });

  it('has no way back from the final states', () => {
    expect(NEXT_STATUS.reunited).toEqual([]);
    expect(NEXT_STATUS.cancelled).toEqual([]);
    expect(NEXT_STATUS.searching).toContain('child_found');
    expect(NEXT_STATUS.dispatched).toContain('accepted');
  });
});

describe('volunteer missions (real DynamoDB + S3)', () => {
  it('registers, dispatches with the frame copied, claims once, walks the statuses and reports found/reunited', async () => {
    // Two responders: the first to accept wins.
    const a = await service.register({ name: 'Asha Rao', phone: '+91 90000 00001', role: 'volunteer' });
    const b = await service.register({ name: 'Vikram Singh', phone: '+91 90000 00002', role: 'security' });
    track(`VOLUNTEER#${a.volunteer.volunteerId}`, 'PROFILE');
    track(`VOLUNTEER#${b.volunteer.volunteerId}`, 'PROFILE');
    expect(await service.authenticate(a.token)).toMatchObject({ name: 'Asha Rao', role: 'volunteer' });
    expect(await service.authenticate('not-a-token')).toBeUndefined();

    // Profile updates with either field alone (each UpdateExpression must only name what it uses).
    const located = await service.updateProfile(a.volunteer.volunteerId, { lastLocation: { lat: 26.9124, lng: 75.7873 } });
    expect(located.lastLocation).toEqual({ lat: 26.9124, lng: 75.7873 });
    const busy = await service.updateProfile(a.volunteer.volunteerId, { availability: 'busy' });
    expect(busy.availability).toBe('busy');
    expect((await service.listVolunteers()).map((v) => v.name)).toContain('Asha Rao');

    // A frame in the Case prefix, like the worker writes it.
    const caseId = crypto.randomUUID();
    const sourceKey = `cases/${caseId}/annotated/test.jpg`;
    const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
    await clients.s3.send(new s3.PutObjectCommand({ Bucket: config.aws.bucket, Key: sourceKey, Body: jpeg, ContentType: 'image/jpeg' }));
    createdObjects.push(sourceKey);

    const mission = await service.dispatch({
      caseId,
      alertId: crypto.randomUUID(),
      portfolio,
      zoneId: 'main-gate',
      zoneLabel: 'Main Gate',
      zoneLabelHi: 'मुख्य द्वार',
      lastSeen: { lat: 26.9124, lng: 75.7873 },
      matchScore: 88,
      reasoning: 'red jacket, yellow backpack',
      attributes: [{ name: 'jacket', expected: 'red', observed: 'red', match: true }],
      sourceFrameKey: sourceKey,
      location: { lat: 26.9124, lng: 75.7873, errorRadiusMeters: 20, droneId: 'drone-1', droneAltitudeMeters: 40, estimatedAt: new Date().toISOString() },
    });
    track('MISSION', mission.missionId);
    expect(mission.frameKey).toBe(`volunteer/${mission.missionId}/match.jpg`);
    createdObjects.push(mission.frameKey!);
    const copied = await clients.s3.send(new s3.HeadObjectCommand({ Bucket: config.aws.bucket, Key: mission.frameKey! }));
    expect(copied.ContentLength).toBe(jpeg.length);

    const view = await service.present(mission);
    expect(view.frameUrl).toMatch(/^https:\/\//);
    expect(view).not.toHaveProperty('frameKey');

    // Broadcast list contains it.
    expect((await service.listMissions()).map((m) => m.missionId)).toContain(mission.missionId);

    // First claim wins; second gets a clear 409.
    const claimed = await service.claim(mission.missionId, a.volunteer);
    expect(claimed.status).toBe('accepted');
    expect(claimed.claimedBy).toMatchObject({ volunteerId: a.volunteer.volunteerId, name: 'Asha Rao' });
    await expect(service.claim(mission.missionId, b.volunteer)).rejects.toMatchObject({ status: 409, code: 'mission_taken' });

    // Only the owner can advance it, and only along the allowed edges.
    await expect(service.advance(mission.missionId, b.volunteer, 'en_route')).rejects.toMatchObject({ status: 403 });
    await expect(service.advance(mission.missionId, a.volunteer, 'child_found')).rejects.toMatchObject({ status: 409 });

    for (const status of ['en_route', 'arrived', 'searching'] as const) {
      const m = await service.advance(mission.missionId, a.volunteer, status);
      expect(m.status).toBe(status);
    }
    const found = await service.advance(mission.missionId, a.volunteer, 'child_found', { note: 'Found near the toy stall', location: { lat: 26.9125, lng: 75.7874 } });
    expect(found.found).toMatchObject({ byName: 'Asha Rao', note: 'Found near the toy stall' });
    await service.advance(mission.missionId, a.volunteer, 'reuniting', { note: 'Walking to the main gate' });
    const reunited = await service.advance(mission.missionId, a.volunteer, 'reunited', { note: 'Handed to the mother at the gate' });
    expect(reunited.reunited).toMatchObject({ byName: 'Asha Rao' });
    expect(reunited.history.map((h) => h.status)).toEqual(['dispatched', 'accepted', 'en_route', 'arrived', 'searching', 'child_found', 'reuniting', 'reunited']);

    // Ended missions leave the active list but stay on the coordinator board.
    expect((await service.listMissions()).map((m) => m.missionId)).not.toContain(mission.missionId);
    expect((await service.listMissions({ includeEnded: true })).map((m) => m.missionId)).toContain(mission.missionId);
  });

  it('expires missions by the stored epoch seconds (no TTL is enabled on the table)', async () => {
    const mission = await service.createDemoMission();
    track('MISSION', mission.missionId);
    expect(mission.demo).toBe(true);
    const later = createVolunteerService({
      docs,
      s3: clients.s3,
      aws: config.aws,
      detection: config.detection,
      now: () => new Date(Date.now() + 25 * 60 * 60 * 1000),
    });
    expect((await later.listMissions({ includeEnded: true })).map((m) => m.missionId)).not.toContain(mission.missionId);
    expect((await service.listMissions()).map((m) => m.missionId)).toContain(mission.missionId);
  });
});
