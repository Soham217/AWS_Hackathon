import fs = require('fs');
import path = require('path');
import zod = require('zod');
import { legacyBedrockSchema, llmSchema, resolveLlmConfig } from '../services/llm/config';

const { z } = zod;

const awsSchema = z.object({
  region: z.string().min(1),
  accountId: z.string().min(1),
  bucket: z.string().min(1),
  /** Bucket KMS key. Transcribe writes its output with it (ticket 12). */
  kmsKeyArn: z.string().min(1).optional(),
  tables: z.object({
    cases: z.string().min(1),
    drones: z.string().min(1),
    sightings: z.string().min(1),
    matchAlerts: z.string().min(1),
    auditLog: z.string().min(1),
    /** Volunteer responders and their missions (single table, pk/sk). */
    volunteers: z.string().min(1).optional(),
  }),
  ttlAttribute: z.string().min(1),
  snsTopicArn: z.string().min(1),
  /** Ticket 10: Polly engine and language for the announcement (the voice itself is detection.pollyVoice). */
  polly: z.object({ engine: z.enum(['neural', 'standard', 'long-form', 'generative']), languageCode: z.string().min(1) }).default({ engine: 'neural', languageCode: 'hi-IN' }),
  rekognitionCollectionPrefix: z.string().min(1).default('safehaven-'),
  cognito: z.object({
    userPoolId: z.string().min(1),
    clientId: z.string().min(1),
    region: z.string().min(1),
  }),
});

const pct = z.number().min(0).max(100);

const detectionSchema = z
  .object({
    /** The footage the worker analyses. The coordinator's drone-feed panel streams the same file. */
    video: z.object({ path: z.string().min(1) }).optional(),
    /** Model provider adapter (ADR 0004): which provider and its settings. */
    llm: llmSchema.optional(),
    /** Deprecated alias of llm.bedrock.modelId and llm.temperature. Still read; see config/README.md. */
    bedrock: legacyBedrockSchema.optional(),
    weights: z.object({ face: z.number().min(0).max(1), description: z.number().min(0).max(1) }),
    matchThreshold: pct,
    minFaceSimilarity: pct,
    window: z.object({ size: z.number().int().min(1), requiredPasses: z.number().int().min(1) }),
    analysisFps: z.number().positive(),
    caseTimeoutMinutes: z.number().positive(),
    /** Ticket 09: how often the backend closes expired open Cases. */
    timeouts: z.object({ checkSeconds: z.number().positive() }).default({ checkSeconds: 15 }),
    faceQuality: z.object({
      minFacePixels: z.number().positive(),
      minSharpness: pct,
      minBrightness: pct,
      maxPoseYaw: z.number().min(0).max(180),
    }),
    presignedUrlSeconds: z.number().int().positive(),
    /** Ticket 11: audit rows expire after this many hours (DynamoDB TTL). Never above the 24 hour retention limit. */
    audit: z.object({ retentionHours: z.number().positive().max(24) }).default({ retentionHours: 24 }),
    securityEmail: z.string(),
    /** Ticket 10: Parent emails go through Amazon SES from this verified sender. Empty = the Parent email is skipped. */
    notifications: z.object({ sesSenderEmail: z.string() }).default({ sesSenderEmail: '' }),
    announcementLanguage: z.enum(['hi', 'en']),
    pollyVoice: z.string().min(1),
    /**
     * Ticket 12: enabled=false switches voice input off (typed descriptions only).
     * provider: 'local-whisper' (the transcriber/ service on this host or a sidecar), 'amazon-transcribe', or 'none'.
     * An unknown provider fails config validation, so the API refuses to start.
     */
    transcription: z
      .object({
        enabled: z.boolean(),
        provider: z.enum(['local-whisper', 'amazon-transcribe', 'none']).default('local-whisper'),
        local: z
          .object({
            url: z.url().default('http://127.0.0.1:8765'),
            /** Upper bound for one transcription call to the local service. */
            timeoutSeconds: z.number().positive().max(600).default(120),
            /** How long a finished (unread) result stays in memory. */
            resultTtlSeconds: z.number().positive().max(3600).default(300),
          })
          .default({ url: 'http://127.0.0.1:8765', timeoutSeconds: 120, resultTtlSeconds: 300 }),
      })
      .default({ enabled: true, provider: 'local-whisper', local: { url: 'http://127.0.0.1:8765', timeoutSeconds: 120, resultTtlSeconds: 300 } }),
  })
  .superRefine((d, ctx) => {
    try {
      resolveLlmConfig(d);
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: (err as Error).message, path: ['llm'] });
    }
    if (Math.abs(d.weights.face + d.weights.description - 1) > 1e-9) {
      ctx.addIssue({ code: 'custom', message: 'weights.face + weights.description must equal 1', path: ['weights'] });
    }
    if (d.window.requiredPasses > d.window.size) {
      ctx.addIssue({ code: 'custom', message: 'window.requiredPasses must not exceed window.size', path: ['window'] });
    }
    if (d.notifications.sesSenderEmail !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.notifications.sesSenderEmail)) {
      ctx.addIssue({ code: 'custom', message: 'notifications.sesSenderEmail must be empty or an email address', path: ['notifications', 'sesSenderEmail'] });
    }
    if (d.securityEmail !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.securityEmail)) {
      ctx.addIssue({ code: 'custom', message: 'securityEmail must be empty or an email address', path: ['securityEmail'] });
    }
  });

const latLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict();

const simulationSchema = z
  .object({
    venue: z.object({
      name: z.string().min(1),
      bounds: z.object({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
    }),
    zones: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9-]+$/, 'must be lowercase letters, digits and dashes'),
          label: z.string().min(1),
          polygon: z.array(latLng).min(3),
          waypoints: z.array(latLng.extend({ altitudeMeters: z.number().positive() })).min(2),
        }),
      )
      .min(1),
    drones: z.array(z.object({ id: z.string().min(1), homeZone: z.string().min(1), speedMetersPerSecond: z.number().positive() })).min(1),
    orbitRadiusMeters: z.number().positive(),
    orbitAltitudeMeters: z.number().positive(),
    maxClimbMetersPerSecond: z.number().positive(),
    dispatchK: z.number().int().min(1),
    tickSeconds: z.number().positive(),
    reconcileSeconds: z.number().positive(),
    camera: z.object({
      pitchDegrees: z.number().gt(0).max(90),
      horizontalFovDegrees: z.number().gt(0).lt(180),
      verticalFovDegrees: z.number().gt(0).lt(180),
    }),
  })
  .superRefine((s, ctx) => {
    const b = s.venue.bounds;
    if (!(b.south < b.north && b.west < b.east)) {
      ctx.addIssue({ code: 'custom', message: 'bounds need south < north and west < east', path: ['venue', 'bounds'] });
    }
    const inside = (p: { lat: number; lng: number }) => p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
    const zoneIds = new Set<string>();
    s.zones.forEach((z, i) => {
      if (zoneIds.has(z.id)) ctx.addIssue({ code: 'custom', message: `duplicate zone id ${z.id}`, path: ['zones', i, 'id'] });
      zoneIds.add(z.id);
      if (![...z.polygon, ...z.waypoints].every(inside)) {
        ctx.addIssue({ code: 'custom', message: `zone ${z.id} has points outside the venue bounds`, path: ['zones', i] });
      }
    });
    const droneIds = new Set<string>();
    s.drones.forEach((d, i) => {
      if (droneIds.has(d.id)) ctx.addIssue({ code: 'custom', message: `duplicate drone id ${d.id}`, path: ['drones', i, 'id'] });
      droneIds.add(d.id);
      if (!zoneIds.has(d.homeZone)) ctx.addIssue({ code: 'custom', message: `unknown homeZone ${d.homeZone}`, path: ['drones', i, 'homeZone'] });
    });
  });
export type AwsConfig = zod.infer<typeof awsSchema>;
export type DetectionConfig = zod.infer<typeof detectionSchema>;
export type SimulationConfig = zod.infer<typeof simulationSchema>;
export interface AppConfig {
  aws: AwsConfig;
  detection: DetectionConfig;
  simulation: SimulationConfig;
}

function formatIssues(file: string, err: zod.ZodError): string {
  const issues = err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  return `Invalid ${file}: ${issues}`;
}

export function parseAwsConfig(raw: unknown): AwsConfig {
  const r = awsSchema.safeParse(raw);
  if (!r.success) throw new Error(formatIssues('config/aws.json', r.error));
  return r.data;
}

export function parseDetectionConfig(raw: unknown): DetectionConfig {
  const r = detectionSchema.safeParse(raw);
  if (!r.success) throw new Error(formatIssues('config/detection.json', r.error));
  return r.data;
}

export function parseSimulationConfig(raw: unknown): SimulationConfig {
  const r = simulationSchema.safeParse(raw);
  if (!r.success) throw new Error(formatIssues('config/simulation.json', r.error));
  return r.data;
}

function readJson(file: string): unknown {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Cannot parse ${file}: ${(err as Error).message}`);
  }
}

/** Repo-root config dir; override with SAFEHAVEN_CONFIG_DIR. Works from src/ and dist/ alike. */
export function configDir(): string {
  return process.env.SAFEHAVEN_CONFIG_DIR ?? path.resolve(__dirname, '..', '..', '..', 'config');
}

/** Reads and validates config files.  */
export function loadConfig(dir: string = configDir()): AppConfig {
  return {
    aws: parseAwsConfig(readJson(path.join(dir, 'aws.json'))),
    detection: parseDetectionConfig(readJson(path.join(dir, 'detection.json'))),
    simulation: parseSimulationConfig(readJson(path.join(dir, 'simulation.json'))),
  };
}