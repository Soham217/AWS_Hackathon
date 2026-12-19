import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import { createApp } from '../src/app';
import type { CaseService } from '../src/services/caseService';
import type { DroneStatus, FleetSimulator } from '../src/services/fleetSimulator';
import { config, coordinatorToken, deleteCase, docs } from './helpers';

/**
 * Drones API seam: real Express app, real Cognito and DynamoDB. Cases are created through the real
 * case service (Bedrock extraction is the only step skipped, so a Portfolio is supplied directly)
 * and closed through the real HTTP endpoint. The simulator is advanced with manual ticks.
 */
let server: http.Server;
let baseUrl: string;
let token: string;
let fleet: FleetSimulator;
let cases: CaseService;
const caseIds: string[] = [];

async function get(path: string, withToken = true) {
  const res = await fetch(baseUrl + path, { headers: withToken ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const drone = async () => ((await get('/api/drones')).json.drones as DroneStatus[]).find((d) => d.droneId === 'drone-1')!;

beforeAll(async () => {
  const app = createApp({ config });
  fleet = app.locals.fleet as FleetSimulator;
  cases = app.locals.cases as CaseService;
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  token = await coordinatorToken();
});

afterAll(async () => {
  await fleet.stop();
  await new Promise<void>((r) => server.close(() => r()));
  await Promise.all(caseIds.map(deleteCase));
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.drones, Key: { droneId: 'drone-1' } }));
});

describe('GET /api/drones and /api/venue', () => {
  it('require a Central Coordinator sign-in', async () => {
    expect((await get('/api/drones', false)).status).toBe(401);
    expect((await get('/api/venue', false)).status).toBe(401);
  });

  it('list the Drone and the Patrol Zones', async () => {
    const d = await get('/api/drones');
    expect(d.status).toBe(200);
    expect(await drone()).toMatchObject({ droneId: 'drone-1', state: 'patrolling', assignedCaseId: null });
    const v = await get('/api/venue');
    expect(v.status).toBe(200);
    expect((v.json.zones as { id: string; polygon: unknown[] }[]).map((z) => z.id).sort()).toEqual(['food-court', 'main-gate', 'stage-area']);
  });
});

describe('Case lifecycle moves the Drone', () => {
  it('opening a Case dispatches it, it orbits, closing returns it and it resumes patrol', async () => {
    const lastSeen = { lat: 26.9138, lng: 75.7895 };
    const c = await cases.create({
      portfolio: { originalText: 'drone api test', language: 'en', clothing: [], jacketColour: null, backpack: { present: null, colour: null }, heightCue: null, approximateAge: null, hair: null, otherDetails: [] },
      lastSeen,
    });
    caseIds.push(c.caseId);

    let d = await drone();
    expect(d).toMatchObject({ state: 'dispatched', assignedCaseId: c.caseId, orbiting: false });
    expect(((await get('/api/drones')).json.dispatches as { caseId: string; point: unknown }[])).toContainEqual({ caseId: c.caseId, point: lastSeen, droneIds: ['drone-1'] });

    for (let i = 0; i < 3000 && !fleet.getDrones()[0].orbiting; i++) fleet.tick(1);
    d = await drone();
    expect(d).toMatchObject({ state: 'dispatched', orbiting: true });

    const closed = await fetch(`${baseUrl}/api/cases/${c.caseId}/close`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(closed.status).toBe(200);
    d = await drone();
    expect(d).toMatchObject({ state: 'returning', assignedCaseId: null });

    for (let i = 0; i < 3000 && fleet.getDrones()[0].state !== 'patrolling'; i++) fleet.tick(1);
    expect((await drone()).state).toBe('patrolling');
  });
});
