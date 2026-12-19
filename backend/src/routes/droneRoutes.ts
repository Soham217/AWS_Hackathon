import express = require('express');
import type { RequestHandler } from 'express';
import { createDroneController } from '../controllers/droneController';
import type { FleetSimulator } from '../services/fleetSimulator';
import type { SimulationConfig } from '../utils/config';

export interface DroneRouteOptions {
  fleet: FleetSimulator;
  simulation: SimulationConfig;
  coordinatorOnly: RequestHandler;
}

export function droneRoutes(opts: DroneRouteOptions): express.Router {
  const router = express.Router();
  const c = createDroneController(opts.fleet, opts.simulation);
  router.get('/drones', opts.coordinatorOnly, c.drones);
  router.get('/venue', opts.coordinatorOnly, c.venue);
  return router;
}
