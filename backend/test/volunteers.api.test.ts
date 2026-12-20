import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ddb = require('@aws-sdk/lib-dynamodb');
import { docs, coordinatorToken, startApp } from './helpers';
import type { RunningApp } from './helpers';
import { config } from './helpers';

/**
 * The volunteer HTTP surface against the real app and DynamoDB: venue-code sign-in, bearer auth,
 * a coordinator-dispatched demo mission, the claim race, status updates and cancellation.
 */
let app: RunningApp;
let token = '';
let volunteerId = '';
let coordinator = '';
const missionIds: string[] = [];

beforeAll(async () => {
  app = await startApp();
  coordinator = await coordinatorToken();
});

afterAll(async () => {
  if (config.aws.tables.volunteers) {
    for (const missionId of missionIds) {
      await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.volunteers, Key: { pk: 'MISSION', sk: missionId } }));
    }
    if (volunteerId) {
      await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.volunteers, Key: { pk: `VOLUNTEER#${volunteerId}`, sk: 'PROFILE' } }));
    }
  }
  await app.close();
});

async function call<T>(path: string, init: { method?: string; body?: unknown; bearer?: string } = {}): Promise<{ status: number; json: T }> {
  const res = await fetch(`${app.baseUrl}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as T };
}

describe('volunteer API', () => {
  it('rejects a wrong venue code and anonymous mission access', async () => {
    const wrong = await call('/api/volunteers/session', { method: 'POST', body: { name: 'Asha Rao', phone: '+91 90000 00001', role: 'volunteer', accessCode: 'nope' } });
    expect(wrong.status).toBe(401);
    const anonymous = await call('/api/volunteer/missions');
    expect(anonymous.status).toBe(401);
  });

  it('signs in a responder and serves the venue geometry', async () => {
    const join = await call<{ token: string; volunteer: { volunteerId: string; name: string } }>('/api/volunteers/session', {
      method: 'POST',
      body: { name: 'Asha Rao', phone: '+91 90000 00001', role: 'volunteer', accessCode: process.env.VOLUNTEER_ACCESS_CODE ?? 'safehaven-demo' },
    });
    expect(join.status).toBe(201);
    token = join.json.token;
    volunteerId = join.json.volunteer.volunteerId;
    expect(token.length).toBeGreaterThan(20);

    const me = await call<{ volunteer: { name: string } }>('/api/volunteers/me', { bearer: token });
    expect(me.status).toBe(200);
    expect(me.json.volunteer.name).toBe('Asha Rao');

    const venue = await call<{ venue: string; zones: { id: string }[]; reunificationPoint: { label: { en: string } } }>('/api/volunteer/venue', { bearer: token });
    expect(venue.status).toBe(200);
    expect(venue.json.zones.length).toBeGreaterThan(0);
    expect(venue.json.reunificationPoint.label.en).toBeTruthy();
  });

  it('receives a coordinator-dispatched mission, claims it and walks the statuses', async () => {
    const demo = await call<{ mission: { missionId: string; status: string } }>('/api/volunteer-missions/demo', { method: 'POST', body: {}, bearer: coordinator });
    expect(demo.status).toBe(201);
    const missionId = demo.json.mission.missionId;
    missionIds.push(missionId);

    const inbox = await call<{ missions: { missionId: string; status: string }[] }>('/api/volunteer/missions', { bearer: token });
    expect(inbox.json.missions.map((m) => m.missionId)).toContain(missionId);

    const claim = await call<{ mission: { status: string; claimedBy: { name: string } } }>(`/api/volunteer/missions/${missionId}/claim`, { method: 'POST', bearer: token });
    expect(claim.status).toBe(200);
    expect(claim.json.mission.status).toBe('accepted');
    expect(claim.json.mission.claimedBy.name).toBe('Asha Rao');

    const second = await call(`/api/volunteer/missions/${missionId}/claim`, { method: 'POST', bearer: token });
    expect(second.status).toBe(409);

    const advance = await call<{ mission: { status: string } }>(`/api/volunteer/missions/${missionId}/status`, { method: 'POST', body: { status: 'en_route', note: 'Leaving the desk' }, bearer: token });
    expect(advance.status).toBe(200);
    expect(advance.json.mission.status).toBe('en_route');

    const board = await call<{ missions: { missionId: string; status: string }[] }>('/api/volunteer-missions', { bearer: coordinator });
    expect(board.json.missions.find((m) => m.missionId === missionId)?.status).toBe('en_route');

    const cancel = await call<{ mission: { status: string } }>(`/api/volunteer-missions/${missionId}/cancel`, { method: 'POST', bearer: coordinator });
    expect(cancel.status).toBe(200);
    expect(cancel.json.mission.status).toBe('cancelled');
  });
});
