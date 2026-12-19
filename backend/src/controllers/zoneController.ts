import type { Request, Response } from 'express';
import type { Zone } from '../utils/zones';

/** Anonymous. The report page needs zone ids, labels (en, hi) and map centres. */
export function createZoneController(zones: Zone[]) {
  return {
    list(_req: Request, res: Response) {
      res.json({ zones: zones.map(({ id, label, center }) => ({ id, label, center })) });
    },
  };
}
