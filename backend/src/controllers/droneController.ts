import type { Request, Response } from 'express';
import type { FleetSimulator } from '../services/fleetSimulator';
import type { SimulationConfig } from '../utils/config';
import { centroid } from '../utils/geo';

export function createDroneController(fleet: FleetSimulator, simulation: SimulationConfig) {
  return {
    /** Central Coordinator. Live Drone status plus the Case points the Drones are serving. */
    drones(_req: Request, res: Response) {
      res.json({ drones: fleet.getDrones(), dispatches: fleet.getDispatches() });
    },

    /** Central Coordinator. Venue bounds and Patrol Zones with their polygons and waypoint loops, for the map. */
    venue(_req: Request, res: Response) {
      res.json({
        name: simulation.venue.name,
        bounds: simulation.venue.bounds,
        orbitRadiusMeters: simulation.orbitRadiusMeters,
        camera: simulation.camera,
        zones: simulation.zones.map((z) => ({ ...z, centre: centroid(z.polygon) })),
      });
    },
  };
}
