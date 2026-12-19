import { describe, expect, it } from 'vitest';
import { bearingDegrees, destinationPoint, distanceMeters } from '../../src/utils/geo';
import { SimulatedGpsProvider, DeviceGpsProvider } from '../../src/services/gpsProvider';
import { interpolateSnapshot, nearestDrones } from '../../src/services/fleetSimulator';
import type { TrackSample } from '../../src/services/fleetSimulator';
import { parseSimulationConfig } from '../../src/utils/config';
import fs = require('fs');
import path = require('path');

const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'simulation.json'), 'utf8'));

describe('geodesic helpers', () => {
  it('computes great-circle distance (Jaipur to Delhi is about 237 km)', () => {
    const d = distanceMeters({ lat: 26.9124, lng: 75.7873 }, { lat: 28.6139, lng: 77.209 });
    expect(d / 1000).toBeGreaterThan(232);
    expect(d / 1000).toBeLessThan(242);
  });

  it('returns 0 for the same point and is symmetric', () => {
    const a = { lat: 26.913, lng: 75.787 };
    const b = { lat: 26.915, lng: 75.79 };
    expect(distanceMeters(a, a)).toBe(0);
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });

  it('destinationPoint and bearing agree with distance', () => {
    const a = { lat: 26.913, lng: 75.787 };
    const b = destinationPoint(a, 90, 100);
    expect(distanceMeters(a, b)).toBeCloseTo(100, 3);
    expect(bearingDegrees(a, b)).toBeCloseTo(90, 1);
  });
});

describe('nearestDrones', () => {
  const drones = [
    { droneId: 'a', position: { lat: 26.913, lng: 75.787 } },
    { droneId: 'b', position: { lat: 26.915, lng: 75.787 } },
    { droneId: 'c', position: { lat: 26.9131, lng: 75.787 } },
  ];
  const point = { lat: 26.9132, lng: 75.787 };
  it('picks the K nearest by distance', () => {
    expect(nearestDrones(drones, point, 1)).toEqual(['c']);
    expect(nearestDrones(drones, point, 2)).toEqual(['c', 'a']);
    expect(nearestDrones(drones, point, 5)).toEqual(['c', 'a', 'b']);
  });
  it('breaks ties on id and handles K = 0', () => {
    const twins = [
      { droneId: 'z', position: { lat: 1, lng: 1 } },
      { droneId: 'y', position: { lat: 1, lng: 1 } },
    ];
    expect(nearestDrones(twins, { lat: 1, lng: 1.001 }, 1)).toEqual(['y']);
    expect(nearestDrones(twins, point, 0)).toEqual([]);
  });
});

describe('SimulatedGpsProvider waypoint loop', () => {
  const sim = parseSimulationConfig(raw);
  it('flies the home zone loop at the configured speed and wraps around', () => {
    let t = 0;
    const gps = new SimulatedGpsProvider(sim, () => t);
    const zone = sim.zones.find((z) => z.id === sim.drones[0].homeZone)!;
    const speed = sim.drones[0].speedMetersPerSecond;
    const start = gps.getFix('drone-1');
    expect(start.position).toEqual({ lat: zone.waypoints[0].lat, lng: zone.waypoints[0].lng });

    let prev = start.position;
    let travelled = 0;
    let loop = 0;
    for (let i = 0; i < zone.waypoints.length; i++) loop += distanceMeters(zone.waypoints[i], zone.waypoints[(i + 1) % zone.waypoints.length]);
    const seconds = Math.ceil(loop / speed) + 1;
    for (let s = 0; s < seconds; s++) {
      t += 1000;
      gps.advance(1);
      const f = gps.getFix('drone-1');
      const step = distanceMeters(prev, f.position);
      expect(step).toBeLessThanOrEqual(speed + 1e-6);
      travelled += step;
      prev = f.position;
    }
    // After a full loop it is back near the first waypoint and has covered about one loop of ground.
    expect(travelled).toBeGreaterThan(loop - speed * 2);
    expect(distanceMeters(prev, zone.waypoints[0])).toBeLessThanOrEqual(speed * 2);
    expect(gps.getFix('drone-1').timestamp).toBe(t);
  });

  it('limits climb rate and reaches the wanted altitude', () => {
    const gps = new SimulatedGpsProvider(sim, () => 0);
    const before = gps.getFix('drone-1').altitudeMeters;
    gps.command('drone-1', { type: 'goto', target: sim.zones[0].waypoints[0], altitudeMeters: before + 20 });
    gps.advance(1);
    expect(gps.getFix('drone-1').altitudeMeters).toBeCloseTo(before + sim.maxClimbMetersPerSecond, 6);
  });

  it('orbits on a circle of the requested radius', () => {
    const gps = new SimulatedGpsProvider(sim, () => 0);
    const centre = { lat: 26.913, lng: 75.787 };
    gps.command('drone-1', { type: 'orbit', centre, radiusMeters: 30, altitudeMeters: 30 });
    for (let i = 0; i < 20; i++) {
      gps.advance(1);
      expect(distanceMeters(centre, gps.getFix('drone-1').position)).toBeCloseTo(30, 3);
    }
  });
});

describe('DeviceGpsProvider', () => {
  it('is an unimplemented stub that never invents data', () => {
    expect(() => new DeviceGpsProvider().getFix('drone-1')).toThrow(/not implemented/);
  });
});

describe('interpolateSnapshot', () => {
  const track: TrackSample[] = [
    { t: 1000, lat: 10, lng: 20, altitudeMeters: 30, headingDegrees: 90 },
    { t: 2000, lat: 12, lng: 22, altitudeMeters: 50, headingDegrees: 100 },
  ];
  it('interpolates between samples', () => {
    const s = interpolateSnapshot('d', track, 1500);
    expect(s.position).toEqual({ lat: 11, lng: 21 });
    expect(s.altitudeMeters).toBe(40);
    expect(s.headingDegrees).toBe(90);
  });
  it('rejects timestamps outside the recorded track', () => {
    expect(() => interpolateSnapshot('d', track, 500)).toThrow(/too old|that old/);
    expect(() => interpolateSnapshot('d', track, 9000)).toThrow(/that new/);
    expect(() => interpolateSnapshot('d', [], 1000)).toThrow(/No position samples/);
  });
});

describe('simulation config validation', () => {
  it('accepts the shipped config', () => {
    expect(parseSimulationConfig(raw).drones[0].id).toBe('drone-1');
  });
  it('rejects a Drone whose home zone does not exist', () => {
    const bad = structuredClone(raw);
    bad.drones[0].homeZone = 'nowhere';
    expect(() => parseSimulationConfig(bad)).toThrow(/homeZone/);
  });
  it('rejects waypoints outside the venue', () => {
    const bad = structuredClone(raw);
    bad.zones[0].waypoints[0].lat = 0;
    expect(() => parseSimulationConfig(bad)).toThrow(/outside the venue/);
  });
});
