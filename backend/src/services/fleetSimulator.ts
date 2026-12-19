import ddb = require('@aws-sdk/lib-dynamodb');
import type { AwsConfig, SimulationConfig } from '../utils/config';
import { bearingDegrees, centroid, destinationPoint, distanceMeters } from '../utils/geo';
import type { LatLng } from '../utils/geo';
import { logger } from '../utils/logger';
import type { Case, CaseService } from './caseService';
import type { CaseEvents } from './caseEvents';
import type { FlightControl, GpsProvider } from './gpsProvider';

export type DroneState = 'patrolling' | 'dispatched' | 'returning';

/** One position sample kept for location estimation. */
export interface TrackSample {
  /** Epoch milliseconds. */
  t: number;
  lat: number;
  lng: number;
  altitudeMeters: number;
  headingDegrees: number;
}

export interface DroneSnapshot {
  droneId: string;
  /** The timestamp that was asked for, epoch milliseconds. */
  timestamp: number;
  position: LatLng;
  altitudeMeters: number;
  headingDegrees: number;
}

export interface DroneStatus {
  droneId: string;
  state: DroneState;
  position: LatLng;
  altitudeMeters: number;
  headingDegrees: number;
  assignedCaseId: string | null;
  /** True once a dispatched Drone has arrived and is circling the last-seen point. */
  orbiting: boolean;
  homeZone: string;
  updatedAt: string;
}

export interface DispatchInfo {
  caseId: string;
  point: LatLng;
  droneIds: string[];
}

/** Samples older than this are dropped from memory (and from the persisted track after `PERSISTED_TRACK`). */
const TRACK_SECONDS = 300;
const PERSISTED_TRACK = 10;
/** getDroneSnapshot accepts a timestamp this far after the newest sample (frame arrived between ticks). */
const FUTURE_TOLERANCE_MS = 2000;
const ARRIVAL_METERS = 1;

/**
 * Pure interpolation of a position at `timestamp` between two track samples (oldest first).
 * Heading is taken from the earlier sample. Throws when the track does not cover the timestamp.
 */
export function interpolateSnapshot(droneId: string, track: TrackSample[], timestamp: number): DroneSnapshot {
  if (track.length === 0) throw new Error(`No position samples for Drone ${droneId}`);
  const first = track[0];
  const last = track[track.length - 1];
  if (timestamp < first.t) throw new Error(`Drone ${droneId} has no position sample that old (${timestamp} < ${first.t})`);
  if (timestamp > last.t + FUTURE_TOLERANCE_MS) throw new Error(`Drone ${droneId} has no position sample that new (${timestamp} > ${last.t})`);
  if (timestamp >= last.t) return toSnapshot(droneId, timestamp, last, last, 0);
  let i = track.length - 2;
  while (i > 0 && track[i].t > timestamp) i--;
  const a = track[i];
  const b = track[i + 1];
  return toSnapshot(droneId, timestamp, a, b, b.t === a.t ? 0 : (timestamp - a.t) / (b.t - a.t));
}

function toSnapshot(droneId: string, timestamp: number, a: TrackSample, b: TrackSample, f: number): DroneSnapshot {
  const lerp = (x: number, y: number) => x + (y - x) * f;
  return {
    droneId,
    timestamp,
    position: { lat: lerp(a.lat, b.lat), lng: lerp(a.lng, b.lng) },
    altitudeMeters: lerp(a.altitudeMeters, b.altitudeMeters),
    headingDegrees: a.headingDegrees,
  };
}

/**
 * Picks the `k` nearest Drones by great-circle distance to `point`. Ties break on Drone id so the
 * result is deterministic.
 */
export function nearestDrones(drones: { droneId: string; position: LatLng }[], point: LatLng, k: number): string[] {
  return drones
    .map((d) => ({ id: d.droneId, dist: distanceMeters(d.position, point) }))
    .sort((a, b) => a.dist - b.dist || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, k))
    .map((d) => d.id);
}

interface DroneRuntime {
  droneId: string;
  homeZone: string;
  state: DroneState;
  assignedCaseId: string | null;
  orbiting: boolean;
  /** Where the current goto leads: the orbit entry point while dispatched, a waypoint while returning. */
  target: LatLng | null;
  returnWaypointIndex: number;
  track: TrackSample[];
  fix: { position: LatLng; altitudeMeters: number; headingDegrees: number; timestamp: number };
}

interface TrackedCase {
  caseId: string;
  point: LatLng;
  /** Order of registration, used as the "newest first" rule. */
  seq: number;
  registeredAtMs: number;
}

export interface FleetOptions {
  gps: GpsProvider;
  flight: FlightControl;
  docs: ddb.DynamoDBDocumentClient;
  aws: AwsConfig;
  simulation: SimulationConfig;
  cases: Pick<CaseService, 'listOpen'>;
  events: CaseEvents;
  /** Clock for timestamps; tests inject a manual clock. */
  now?: () => number;
}

/**
 * Drives the Drones once per tick and runs Dispatch.
 *
 * States: patrolling (flying the home zone loop), dispatched (flying to the last-seen point, then
 * orbiting it at orbitRadiusMeters) and returning (flying back to the nearest loop waypoint).
 * There is no scanning state: analysis depends on open Cases, not on the Drone.
 *
 * Dispatch rules (deterministic):
 *  - A Drone serves one Case at a time. A Case wants `dispatchK` Drones.
 *  - Available Drones are those not dispatched (patrolling or returning). The K nearest to the
 *    last-seen point by great-circle distance are sent; ties break on Drone id.
 *  - A Case that finds too few free Drones waits. Whenever a Drone frees up, waiting Cases are
 *    served newest first (K nearest free Drones each, topping up Cases that have fewer than K).
 *  - A Case without lastSeen uses the centre of its zone. A Case with neither is not dispatched.
 *  - When a Case ends (closed, confirmed, timed out or expired) its Drones return to patrol.
 */
export class FleetSimulator {
  private readonly drones = new Map<string, DroneRuntime>();
  private readonly cases = new Map<string, TrackedCase>();
  private readonly now: () => number;
  private readonly zoneCentres = new Map<string, LatLng>();
  private seq = 0;
  private timer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  private persisting: Promise<void> | null = null;
  private lastPersist: Promise<void> = Promise.resolve();

  constructor(private readonly opts: FleetOptions) {
    this.now = opts.now ?? Date.now;
    for (const z of opts.simulation.zones) this.zoneCentres.set(z.id, centroid(z.polygon));
    for (const def of opts.simulation.drones) {
      const fix = opts.gps.getFix(def.id);
      this.drones.set(def.id, {
        droneId: def.id,
        homeZone: def.homeZone,
        state: 'patrolling',
        assignedCaseId: null,
        orbiting: false,
        target: null,
        returnWaypointIndex: 0,
        track: [],
        fix,
      });
      this.record(this.drones.get(def.id)!);
    }
    opts.events.onOpened((c) => void this.dispatchCase(c));
    opts.events.onClosed((c) => this.release(c.caseId));
  }

  /** Starts ticking every tickSeconds and syncs with the open Cases already stored (after a restart). */
  async start(): Promise<void> {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick();
      this.tickCount++;
      const every = Math.max(1, Math.round(this.opts.simulation.reconcileSeconds / this.opts.simulation.tickSeconds));
      if (this.tickCount % every === 0) void this.reconcile().catch((err) => logger.error('fleet reconcile failed', { error: String(err) }));
    }, this.opts.simulation.tickSeconds * 1000);
    await this.reconcile().catch((err) => logger.error('fleet initial reconcile failed', { error: String(err) }));
  }

  /** Stops ticking and waits for the last DynamoDB write. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
  }

  /** Resolves when the in-flight state write (if any) is done. */
  async flush(): Promise<void> {
    await this.lastPersist;
  }

  /** Advances every Drone by `dtSeconds` (default tickSeconds), updates states and stores them. */
  tick(dtSeconds: number = this.opts.simulation.tickSeconds): void {
    this.opts.flight.advance(dtSeconds);
    for (const d of this.drones.values()) {
      const fix = this.opts.gps.getFix(d.droneId);
      d.fix = fix;
      this.updateState(d);
      this.record(d);
    }
    this.persist();
  }

  private updateState(d: DroneRuntime): void {
    const pos = d.fix.position;
    if (d.state === 'dispatched' && !d.orbiting && d.target && distanceMeters(pos, d.target) <= ARRIVAL_METERS) {
      const c = d.assignedCaseId ? this.cases.get(d.assignedCaseId) : undefined;
      if (c) {
        d.orbiting = true;
        this.opts.flight.command(d.droneId, { type: 'orbit', centre: c.point, radiusMeters: this.opts.simulation.orbitRadiusMeters, altitudeMeters: this.opts.simulation.orbitAltitudeMeters });
      }
    } else if (d.state === 'returning' && d.target && distanceMeters(pos, d.target) <= ARRIVAL_METERS) {
      d.state = 'patrolling';
      d.target = null;
      this.opts.flight.command(d.droneId, { type: 'patrol', nextWaypointIndex: d.returnWaypointIndex });
      logger.info('drone patrolling', { droneId: d.droneId });
    }
  }

  private record(d: DroneRuntime): void {
    const f = d.fix;
    d.track.push({ t: f.timestamp, lat: f.position.lat, lng: f.position.lng, altitudeMeters: f.altitudeMeters, headingDegrees: f.headingDegrees });
    const cutoff = f.timestamp - TRACK_SECONDS * 1000;
    while (d.track.length > 2 && d.track[0].t < cutoff) d.track.shift();
  }

  // ---- Dispatch ----------------------------------------------------------------------------

  /** Case lifecycle hook: a Case opened. */
  private dispatchCase(c: Case): void {
    const point = c.lastSeen ?? (c.zone ? this.zoneCentres.get(c.zone) : undefined);
    if (!point) {
      logger.warn('case has no last-seen point or known zone; no drone dispatched', { caseId: c.caseId });
      return;
    }
    this.dispatch(c.caseId, point);
  }

  /**
   * Registers an open Case and sends the nearest available Drones to `lastSeen`.
   * Returns the ids of the Drones assigned to this Case right now (empty when it has to wait).
   */
  dispatch(caseId: string, lastSeen: LatLng): string[] {
    if (!this.cases.has(caseId)) this.cases.set(caseId, { caseId, point: lastSeen, seq: this.seq++, registeredAtMs: this.now() });
    this.assignWaiting();
    return this.dronesFor(caseId).map((d) => d.droneId);
  }

  /** Marks a Case as ended; its Drones return to their patrol loop, or take the newest waiting Case. */
  release(caseId: string): void {
    if (!this.cases.delete(caseId)) return;
    for (const d of this.dronesFor(caseId)) this.sendHome(d);
    this.assignWaiting();
  }

  private dronesFor(caseId: string): DroneRuntime[] {
    return [...this.drones.values()].filter((d) => d.assignedCaseId === caseId);
  }

  private assignWaiting(): void {
    const k = this.opts.simulation.dispatchK;
    const waiting = [...this.cases.values()].filter((c) => this.dronesFor(c.caseId).length < k).sort((a, b) => b.seq - a.seq);
    for (const c of waiting) {
      const free = [...this.drones.values()].filter((d) => d.state !== 'dispatched');
      const need = k - this.dronesFor(c.caseId).length;
      const picked = nearestDrones(free.map((d) => ({ droneId: d.droneId, position: d.fix.position })), c.point, need);
      for (const id of picked) this.send(this.drones.get(id)!, c);
    }
  }

  private send(d: DroneRuntime, c: TrackedCase): void {
    const radius = this.opts.simulation.orbitRadiusMeters;
    // Straight line to the point, stopping on the orbit circle on the Drone's side of it.
    const entry = destinationPoint(c.point, distanceMeters(c.point, d.fix.position) < 1e-6 ? 0 : bearingDegrees(c.point, d.fix.position), radius);
    d.state = 'dispatched';
    d.assignedCaseId = c.caseId;
    d.orbiting = false;
    d.target = entry;
    this.opts.flight.command(d.droneId, { type: 'goto', target: entry, altitudeMeters: this.opts.simulation.orbitAltitudeMeters });
    logger.info('drone dispatched', { droneId: d.droneId, caseId: c.caseId });
  }

  private sendHome(d: DroneRuntime): void {
    const zone = this.opts.simulation.zones.find((z) => z.id === d.homeZone)!;
    let best = 0;
    let bestDist = Infinity;
    zone.waypoints.forEach((w, i) => {
      const dist = distanceMeters(d.fix.position, w);
      if (dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    });
    d.state = 'returning';
    d.assignedCaseId = null;
    d.orbiting = false;
    d.target = { lat: zone.waypoints[best].lat, lng: zone.waypoints[best].lng };
    d.returnWaypointIndex = (best + 1) % zone.waypoints.length;
    this.opts.flight.command(d.droneId, { type: 'goto', target: d.target, altitudeMeters: zone.waypoints[best].altitudeMeters });
    logger.info('drone returning', { droneId: d.droneId });
  }

  /**
   * Brings Drone assignments in line with the Cases stored in DynamoDB: dispatches open Cases the
   * simulator has not heard about (restart, other writers) and releases Cases that are no longer
   * open or have passed their expiry (timeout).
   */
  async reconcile(): Promise<void> {
    const startedAt = this.now();
    const open = await this.opts.cases.listOpen();
    const nowSeconds = Math.floor(this.now() / 1000);
    const live = open.filter((c) => c.expiresAt > nowSeconds);
    const liveIds = new Set(live.map((c) => c.caseId));
    for (const c of this.cases.values()) {
      // A Case registered after the list was read is not stale just because it is missing from it.
      if (!liveIds.has(c.caseId) && c.registeredAtMs < startedAt) this.release(c.caseId);
    }
    for (const c of live) if (!this.cases.has(c.caseId)) this.dispatchCase(c);
  }

  // ---- Reads -------------------------------------------------------------------------------

  getDrones(): DroneStatus[] {
    return [...this.drones.values()].map((d) => this.status(d));
  }

  getDispatches(): DispatchInfo[] {
    return [...this.cases.values()]
      .sort((a, b) => a.seq - b.seq)
      .map((c) => ({ caseId: c.caseId, point: c.point, droneIds: this.dronesFor(c.caseId).map((d) => d.droneId) }));
  }

  /**
   * The Drone's position, altitude and heading at `timestamp` (epoch ms), interpolated from the
   * last five minutes of samples. Used by location estimation (ticket 08). Throws when the
   * Drone is unknown or no sample covers the timestamp.
   */
  getDroneSnapshot(droneId: string, timestamp: number | Date): DroneSnapshot {
    const d = this.drones.get(droneId);
    if (!d) throw new Error(`Unknown Drone ${droneId}`);
    return interpolateSnapshot(droneId, d.track, typeof timestamp === 'number' ? timestamp : timestamp.getTime());
  }

  private status(d: DroneRuntime): DroneStatus {
    return {
      droneId: d.droneId,
      state: d.state,
      position: d.fix.position,
      altitudeMeters: d.fix.altitudeMeters,
      headingDegrees: d.fix.headingDegrees,
      assignedCaseId: d.assignedCaseId,
      orbiting: d.orbiting,
      homeZone: d.homeZone,
      updatedAt: new Date(d.fix.timestamp).toISOString(),
    };
  }

  // ---- Persistence -------------------------------------------------------------------------

  /** Writes every Drone to DynamoDB. Skips a tick's write when the previous one is still running. */
  private persist(): void {
    if (this.persisting) return;
    const items = [...this.drones.values()].map((d) => ({
      droneId: d.droneId,
      state: d.state,
      position: d.fix.position,
      altitudeMeters: d.fix.altitudeMeters,
      headingDegrees: d.fix.headingDegrees,
      assignedCaseId: d.assignedCaseId ?? undefined,
      orbiting: d.orbiting,
      homeZone: d.homeZone,
      updatedAt: new Date(d.fix.timestamp).toISOString(),
      updatedAtMs: d.fix.timestamp,
      track: d.track.slice(-PERSISTED_TRACK),
    }));
    const write = Promise.all(items.map((Item) => this.opts.docs.send(new ddb.PutCommand({ TableName: this.opts.aws.tables.drones, Item }))))
      .then(() => undefined)
      .catch((err) => logger.error('drone state write failed', { error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) }))
      .finally(() => {
        this.persisting = null;
      });
    this.persisting = write;
    this.lastPersist = write;
  }
}
