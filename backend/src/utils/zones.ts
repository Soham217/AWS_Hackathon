import fs = require('fs');
import path = require('path');
import zod = require('zod');
import { configDir } from './config';
import type { SimulationConfig } from './config';

const { z } = zod;

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const zonesSchema = z.object({
  venue: z.string().min(1),
  zones: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        label: z.object({ en: z.string().min(1), hi: z.string().min(1) }),
        center: point,
        bounds: z.object({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
      }),
    )
    .min(1),
});

/** A Parent-facing zone from config/zones.json (ticket 04). */
export type Zone = zod.infer<typeof zonesSchema>['zones'][number];

export function parseZones(raw: unknown): Zone[] {
  const r = zonesSchema.safeParse(raw);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`Invalid config/zones.json: ${issues}`);
  }
  return r.data.zones;
}

/** The single backend zones loader: reads config/zones.json (Parent-facing ids, labels, centres). */
export function loadZones(dir: string = configDir()): Zone[] {
  const text = fs.readFileSync(path.join(dir, 'zones.json'), 'utf8').replace(/^\uFEFF/, '');
  return parseZones(JSON.parse(text));
}

/** Fails fast when config/zones.json and config/simulation.json do not describe the same Patrol Zone ids. */
export function assertZonesMatchSimulation(zones: Zone[], simulation: SimulationConfig): void {
  const a = zones.map((z) => z.id).sort().join(',');
  const b = simulation.zones.map((z) => z.id).sort().join(',');
  if (a !== b) throw new Error(`config/zones.json zone ids (${a}) must match config/simulation.json zone ids (${b})`);
}
