import { bearingDegrees, destinationPoint, distanceMeters } from '../utils/geo';
import type { LatLng } from '../utils/geo';
import type { SimulationConfig } from '../utils/config';

/** One position report for a Drone. */
export interface GpsFix {
  droneId: string;
  /** Epoch milliseconds. */
  timestamp: number;
  position: LatLng;
  altitudeMeters: number;
  /** Degrees clockwise from north. */
  headingDegrees: number;
}

/**
 * Source of Drone position and altitude. This is the one deliberately simulated input of the
 * system (`SimulatedGpsProvider`); everything downstream treats it as a real feed. The `device`
 * implementation reads real Drone telemetry and is not built yet.
 */
export interface GpsProvider {
  readonly kind: 'simulated' | 'device';
  getFix(droneId: string): GpsFix;
}

/** What a Drone should be doing. Real Drones would receive these as flight commands. */
export type FlightCommand =
  | { type: 'patrol'; nextWaypointIndex: number }
  | { type: 'goto'; target: LatLng; altitudeMeters: number }
  | { type: 'orbit'; centre: LatLng; radiusMeters: number; altitudeMeters: number };

/** Flight control for simulated Drones. A device fleet would implement this over its own radio link. */
export interface FlightControl {
  command(droneId: string, cmd: FlightCommand): void;
  /** Moves every Drone forward by `dtSeconds` of flight. */
  advance(dtSeconds: number): void;
}

/**
 * Future real GPS source: reads telemetry from the Drone hardware (for example MAVLink position
 * messages) and returns it as a GpsFix. Intentionally unimplemented. It never returns made-up data.
 */
export class DeviceGpsProvider implements GpsProvider {
  readonly kind = 'device' as const;
  getFix(_droneId: string): GpsFix {
    throw new Error('DeviceGpsProvider is not implemented: real Drone GPS integration is not built yet');
  }
}

interface SimDrone {
  position: LatLng;
  altitude: number;
  heading: number;
  speed: number;
  waypoints: (LatLng & { altitudeMeters: number })[];
  nextWaypoint: number;
  cmd: FlightCommand;
  /** Bearing from the orbit centre to the Drone while orbiting. */
  orbitAngle: number;
}

/**
 * Simulated Drones. Each flies a waypoint loop of its home Patrol Zone, goes straight to a target,
 * or orbits a point, at its configured speed. Altitude changes at maxClimbMetersPerSecond towards
 * the altitude wanted by the current command (the next waypoint's altitude while patrolling).
 */
export class SimulatedGpsProvider implements GpsProvider, FlightControl {
  readonly kind = 'simulated' as const;
  private drones = new Map<string, SimDrone>();

  constructor(
    private readonly config: Pick<SimulationConfig, 'zones' | 'drones' | 'maxClimbMetersPerSecond'>,
    private readonly now: () => number = Date.now,
  ) {
    for (const def of config.drones) {
      const zone = config.zones.find((z) => z.id === def.homeZone);
      if (!zone) throw new Error(`Drone ${def.id} has unknown homeZone ${def.homeZone}`);
      const start = zone.waypoints[0];
      this.drones.set(def.id, {
        position: { lat: start.lat, lng: start.lng },
        altitude: start.altitudeMeters,
        heading: bearingDegrees(start, zone.waypoints[1]),
        speed: def.speedMetersPerSecond,
        waypoints: zone.waypoints,
        nextWaypoint: 1 % zone.waypoints.length,
        cmd: { type: 'patrol', nextWaypointIndex: 1 % zone.waypoints.length },
        orbitAngle: 0,
      });
    }
  }

  private drone(id: string): SimDrone {
    const d = this.drones.get(id);
    if (!d) throw new Error(`Unknown Drone ${id}`);
    return d;
  }

  getFix(droneId: string): GpsFix {
    const d = this.drone(droneId);
    return { droneId, timestamp: this.now(), position: { ...d.position }, altitudeMeters: d.altitude, headingDegrees: d.heading };
  }

  command(droneId: string, cmd: FlightCommand): void {
    const d = this.drone(droneId);
    d.cmd = cmd;
    if (cmd.type === 'patrol') d.nextWaypoint = cmd.nextWaypointIndex % d.waypoints.length;
    if (cmd.type === 'orbit') d.orbitAngle = bearingDegrees(cmd.centre, d.position);
  }

  advance(dtSeconds: number): void {
    for (const d of this.drones.values()) {
      let wantedAltitude: number;
      const cmd = d.cmd;
      if (cmd.type === 'orbit') {
        wantedAltitude = cmd.altitudeMeters;
        const step = ((d.speed * dtSeconds) / cmd.radiusMeters) * (180 / Math.PI);
        d.orbitAngle = (d.orbitAngle + step) % 360;
        d.position = destinationPoint(cmd.centre, d.orbitAngle, cmd.radiusMeters);
        d.heading = (d.orbitAngle + 90) % 360; // clockwise tangent
      } else if (cmd.type === 'goto') {
        wantedAltitude = cmd.altitudeMeters;
        this.moveToward(d, cmd.target, d.speed * dtSeconds);
      } else {
        // patrol: follow the loop, carrying any unused distance into the next leg
        let budget = d.speed * dtSeconds;
        wantedAltitude = d.waypoints[d.nextWaypoint].altitudeMeters;
        for (let hops = 0; budget > 1e-9 && hops <= d.waypoints.length; hops++) {
          budget = this.moveToward(d, d.waypoints[d.nextWaypoint], budget);
          if (distanceMeters(d.position, d.waypoints[d.nextWaypoint]) > 1e-6) break;
          d.nextWaypoint = (d.nextWaypoint + 1) % d.waypoints.length;
          wantedAltitude = d.waypoints[d.nextWaypoint].altitudeMeters;
        }
      }
      const climb = this.config.maxClimbMetersPerSecond * dtSeconds;
      d.altitude += Math.max(-climb, Math.min(climb, wantedAltitude - d.altitude));
    }
  }

  /** Moves up to `budget` metres toward `target`; returns the unused budget. */
  private moveToward(d: SimDrone, target: LatLng, budget: number): number {
    const dist = distanceMeters(d.position, target);
    if (dist < 1e-6) return budget;
    d.heading = bearingDegrees(d.position, target);
    if (dist <= budget) {
      d.position = { lat: target.lat, lng: target.lng };
      return budget - dist;
    }
    d.position = destinationPoint(d.position, d.heading, budget);
    return 0;
  }
}
