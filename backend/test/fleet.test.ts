import { afterAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import { config, docs } from './helpers';
import { createCaseEvents } from '../src/services/caseEvents';
import { createCaseService } from '../src/services/caseService';
import type { Case } from '../src/services/caseService';
import { FleetSimulator } from '../src/services/fleetSimulator';
import { SimulatedGpsProvider } from '../src/services/gpsProvider';
import { distanceMeters } from '../src/utils/geo';
import type { SimulationConfig } from '../src/utils/config';

/**
 * Fleet simulator state machine against the real DynamoDB (drones and cases tables).
 * The simulator is driven by manual tick() calls and a manual clock, so it is fast and deterministic.
 * Drone ids are unique per run and removed afterwards.
 */
const run = crypto.randomUUID().slice(0, 8);
const droneIds: string[] = [];
const caseIds: string[] = [];
let builds = 0;

function simConfig(droneCount: number, k: number): SimulationConfig {
  const sim = structuredClone(config.simulation);
  const build = builds++;
  const homes = ['main-gate', 'food-court', 'stage-area'];
  sim.drones = Array.from({ length: droneCount }, (_, i) => {
    const id = `test-${run}-${build}-${i}`;
    droneIds.push(id);
    return { id, homeZone: homes[i % homes.length], speedMetersPerSecond: 8 };
  });
  sim.dispatchK = k;
  return sim;
}

function build(droneCount: number, k: number) {
  const simulation = simConfig(droneCount, k);
  let t = Date.now();
  const clock = () => t;
  const gps = new SimulatedGpsProvider(simulation, clock);
  const events = createCaseEvents();
  const cases = createCaseService(docs, config.aws, config.detection, events);
  const fleet = new FleetSimulator({ gps, flight: gps, docs, aws: config.aws, simulation, cases, events, now: clock });
  /** Ticks one simulated second per call until `done`, at most `max` ticks. */
  const tickUntil = (done: () => boolean, max = 3000) => {
    for (let i = 0; i < max && !done(); i++) {
      t += 1000;
      fleet.tick(1);
    }
    expect(done()).toBe(true);
  };
  /** Advances the clock and the simulation by one second. */
  const step = () => {
    t += 1000;
    fleet.tick(1);
  };
  const drone = (id: string) => fleet.getDrones().find((d) => d.droneId === id)!;
  const open = async (lastSeen: { lat: number; lng: number }): Promise<Case> => {
    const c = await cases.create({
      portfolio: { originalText: `fleet test ${run}`, language: 'en', clothing: [], jacketColour: null, backpack: { present: null, colour: null }, heightCue: null, approximateAge: null, hair: null, otherDetails: [] },
      lastSeen,
    });
    caseIds.push(c.caseId);
    return c;
  };
  return { simulation, fleet, cases, events, tickUntil, step, drone, open, clock: () => t };
}

afterAll(async () => {
  await Promise.all([
    ...droneIds.map((droneId) => docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.drones, Key: { droneId } }))),
    ...caseIds.map((caseId) => docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.cases, Key: { caseId } }))),
  ]);
});

describe('single Drone: dispatched -> orbit -> returning -> patrolling', () => {
  it('follows the full lifecycle when a Case opens and closes', async () => {
    const { fleet, cases, tickUntil, drone, open, simulation } = build(1, 1);
    const id = simulation.drones[0].id;
    expect(drone(id).state).toBe('patrolling');

    const lastSeen = { lat: 26.9138, lng: 75.7895 }; // food court
    const c = await open(lastSeen); // the case service emits; the fleet reacts, no direct call
    expect(drone(id)).toMatchObject({ state: 'dispatched', assignedCaseId: c.caseId, orbiting: false });
    expect(fleet.getDispatches()).toEqual([{ caseId: c.caseId, point: lastSeen, droneIds: [id] }]);

    tickUntil(() => drone(id).orbiting);
    expect(drone(id).state).toBe('dispatched');
    expect(drone(id).altitudeMeters).toBeCloseTo(simulation.orbitAltitudeMeters, 0);
    for (let i = 0; i < 15; i++) {
      fleet.tick(1);
      expect(distanceMeters(drone(id).position, lastSeen)).toBeCloseTo(simulation.orbitRadiusMeters, 1);
    }

    await cases.close(c.caseId, 'closed_found_elsewhere'); // emits closed
    expect(drone(id)).toMatchObject({ state: 'returning', assignedCaseId: null, orbiting: false });
    expect(fleet.getDispatches()).toEqual([]);

    tickUntil(() => drone(id).state === 'patrolling');
    const zone = simulation.zones.find((z) => z.id === simulation.drones[0].homeZone)!;
    expect(zone.waypoints.some((w) => distanceMeters(w, drone(id).position) < 20)).toBe(true);
    // and it keeps flying the loop
    const before = drone(id).position;
    fleet.tick(1);
    expect(distanceMeters(before, drone(id).position)).toBeGreaterThan(1);
  });

  it('stores the Drone state in DynamoDB', async () => {
    const { fleet, tickUntil, drone, simulation } = build(1, 1);
    const id = simulation.drones[0].id;
    tickUntil(() => true);
    fleet.tick(1);
    await fleet.flush();
    const res = await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.drones, Key: { droneId: id }, ConsistentRead: true }));
    expect(res.Item).toMatchObject({ droneId: id, state: 'patrolling', homeZone: simulation.drones[0].homeZone });
    expect(res.Item!.position).toEqual(drone(id).position);
    expect(res.Item!.altitudeMeters).toBe(drone(id).altitudeMeters);
    expect(Array.isArray(res.Item!.track)).toBe(true);
  });

  it('answers getDroneSnapshot between ticks and rejects times it has no data for', () => {
    const { fleet, clock, drone, simulation, step } = build(1, 1);
    const id = simulation.drones[0].id;
    const t0 = clock();
    step();
    const p1 = drone(id).position;
    const snap = fleet.getDroneSnapshot(id, t0); // the construction sample
    expect(snap.timestamp).toBe(t0);
    expect(snap.altitudeMeters).toBeGreaterThan(0);
    expect(fleet.getDroneSnapshot(id, new Date(t0)).position).toEqual(snap.position);
    expect(snap.position).not.toEqual(p1);
    expect(() => fleet.getDroneSnapshot(id, t0 - 60_000)).toThrow(/no position sample/);
    expect(() => fleet.getDroneSnapshot('nope', t0)).toThrow(/Unknown Drone/);
  });
});

describe('Dispatch with K > 1', () => {
  it('sends the K nearest available Drones by distance and leaves the rest patrolling', async () => {
    const { fleet, drone, open, simulation } = build(3, 2);
    const point = { lat: 26.9138, lng: 75.7895 };
    const ranked = simulation.drones
      .map((d) => ({ id: d.id, dist: distanceMeters(drone(d.id).position, point) }))
      .sort((a, b) => a.dist - b.dist);
    const c = await open(point);
    const sent = fleet.getDispatches()[0].droneIds;
    expect(new Set(sent)).toEqual(new Set([ranked[0].id, ranked[1].id]));
    expect(drone(ranked[2].id).state).toBe('patrolling');
    for (const id of sent) expect(drone(id)).toMatchObject({ state: 'dispatched', assignedCaseId: c.caseId });
  });

  it('serves a second Case with the remaining Drone and queues a third until one frees up (newest first)', async () => {
    const { fleet, cases, drone, open, simulation } = build(2, 1);
    const [a, b] = simulation.drones.map((d) => d.id);
    const c1 = await open({ lat: 26.9124, lng: 75.7873 });
    const c2 = await open({ lat: 26.9152, lng: 75.7872 });
    const c3 = await open({ lat: 26.9138, lng: 75.7895 });
    const c4 = await open({ lat: 26.9120, lng: 75.7870 });
    expect([a, b].map((id) => drone(id).state)).toEqual(['dispatched', 'dispatched']);
    expect(fleet.getDispatches().filter((d) => d.droneIds.length === 0).map((d) => d.caseId)).toEqual([c3.caseId, c4.caseId]);

    const freed = fleet.getDispatches().find((d) => d.caseId === c1.caseId)!.droneIds[0];
    await cases.close(c1.caseId, 'timed_out');
    // the newest waiting Case (c4) takes the freed Drone directly, with no return to patrol
    expect(drone(freed)).toMatchObject({ state: 'dispatched', assignedCaseId: c4.caseId });
    expect(fleet.getDispatches().find((d) => d.caseId === c3.caseId)!.droneIds).toEqual([]);
    expect(c2.caseId).toBeTruthy();
  });
});

describe('reconcile with the stored Cases', () => {
  it('dispatches an open Case it was not told about and releases it once it is closed', async () => {
    const { fleet, drone, simulation, step } = build(1, 1);
    const id = simulation.drones[0].id;
    // A separate service without events: the fleet can only learn about this Case from DynamoDB.
    const silent = createCaseService(docs, config.aws, config.detection);
    const c = await silent.create({
      portfolio: { originalText: `fleet test ${run}`, language: 'en', clothing: [], jacketColour: null, backpack: { present: null, colour: null }, heightCue: null, approximateAge: null, hair: null, otherDetails: [] },
      lastSeen: { lat: 26.9138, lng: 75.7895 },
    });
    caseIds.push(c.caseId);
    expect(drone(id).state).toBe('patrolling');
    await fleet.reconcile();
    expect(fleet.getDispatches().some((d) => d.caseId === c.caseId)).toBe(true);
    expect(drone(id).state).toBe('dispatched');

    await silent.close(c.caseId, 'confirmed');
    step(); // time passes, so the fleet's registration of the Case predates the next read
    await fleet.reconcile();
    expect(fleet.getDispatches().some((d) => d.caseId === c.caseId)).toBe(false);
    // The table may hold other open Cases (other tests, a live demo); then the Drone moves on to the newest of those.
    expect(drone(id).assignedCaseId).not.toBe(c.caseId);
    expect(['returning', 'dispatched']).toContain(drone(id).state);
  });

  it('stops its timer cleanly', async () => {
    const { fleet } = build(1, 1);
    await fleet.start();
    await fleet.stop();
    await fleet.stop(); // idempotent
  });
});