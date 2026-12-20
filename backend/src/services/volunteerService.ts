import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { presign } from '../utils/presign';
import type { AlertLocation } from './alertService';
import type { Portfolio } from './portfolioSchema';

/** Who the volunteer is at the venue. `security` and `medic` are staff roles; `volunteer` is the general helper. */
export type VolunteerRole = 'volunteer' | 'security' | 'medic';
export type VolunteerAvailability = 'available' | 'busy' | 'off';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface VolunteerProfile {
  volunteerId: string;
  name: string;
  phone: string;
  role: VolunteerRole;
  availability: VolunteerAvailability;
  createdAt: string;
  lastSeenAt: string;
  lastLocation?: LatLng;
}

/**
 * One child's response mission. It is created when the Central Coordinator confirms a Match Alert, and
 * carries a self-contained snapshot of everything a volunteer needs: the Portfolio, the match evidence,
 * the estimated location and the annotated frame (copied out of the Case prefix before deletion).
 */
export interface VolunteerMission {
  missionId: string;
  caseId: string;
  alertId: string;
  status: MissionStatus;
  createdAt: string;
  updatedAt: string;
  child: {
    portfolio: Portfolio;
    zoneId?: string;
    zoneLabel?: string;
    zoneLabelHi?: string;
    lastSeen?: LatLng;
  };
  matchScore: number;
  reasoning: string;
  attributes: { name: string; expected: string; observed: string; match: boolean | 'unknown' }[];
  /** S3 key of the copied annotated frame. Cleared from every API response (a presigned URL is returned instead). */
  frameKey?: string;
  location?: AlertLocation | null;
  locationReason?: string;
  capturedAt?: string;
  claimedBy?: { volunteerId: string; name: string; phone: string; role: VolunteerRole };
  found?: { at: string; byName: string; note: string; location?: LatLng };
  reunited?: { at: string; byName: string; note: string };
  history: MissionEvent[];
  /** True for a mission seeded from the console without a real Match Alert. */
  demo?: boolean;
  /** Epoch seconds. The table has no TTL (IAM denied UpdateTimeToLive), so the service filters expired items. */
  expiresAt: number;
}

export type MissionStatus =
  | 'dispatched'
  | 'accepted'
  | 'en_route'
  | 'arrived'
  | 'searching'
  | 'child_found'
  | 'reuniting'
  | 'reunited'
  | 'cancelled';

export interface MissionEvent {
  at: string;
  status: MissionStatus;
  byName?: string;
  note?: string;
  location?: LatLng;
}

/** API shape: the stored mission without the S3 key, plus a short-lived frame URL. */
export type MissionView = Omit<VolunteerMission, 'frameKey'> & {
  frameUrl?: string;
  frameUrlExpiresInSeconds?: number;
};

export interface RegisterInput {
  name: string;
  phone: string;
  role: VolunteerRole;
}

export interface DispatchInput {
  caseId: string;
  alertId: string;
  portfolio: Portfolio;
  zoneId?: string;
  zoneLabel?: string;
  zoneLabelHi?: string;
  lastSeen?: LatLng;
  matchScore: number;
  reasoning: string;
  attributes: VolunteerMission['attributes'];
  sourceFrameKey?: string;
  location?: AlertLocation | null;
  locationReason?: string;
  capturedAt?: string;
}

export interface DemoMissionInput {
  zoneId?: string;
  zoneLabel?: string;
  zoneLabelHi?: string;
  center?: LatLng;
  /** Pick a canned child deterministically (the console uses random). */
  variantIndex?: number;
}

export interface VolunteerService {
  register(input: RegisterInput): Promise<{ volunteer: VolunteerProfile; token: string }>;
  /** Resolves the Volunteer for a bearer token, or undefined when the token is unknown. */
  authenticate(token: string): Promise<VolunteerProfile | undefined>;
  updateProfile(volunteerId: string, patch: { availability?: VolunteerAvailability; lastLocation?: LatLng }): Promise<VolunteerProfile>;
  listVolunteers(): Promise<VolunteerProfile[]>;
  dispatch(input: DispatchInput): Promise<VolunteerMission>;
  createDemoMission(input?: DemoMissionInput): Promise<VolunteerMission>;
  listMissions(opts?: { includeEnded?: boolean }): Promise<VolunteerMission[]>;
  getMission(missionId: string): Promise<VolunteerMission>;
  claim(missionId: string, volunteer: VolunteerProfile): Promise<VolunteerMission>;
  advance(
    missionId: string,
    volunteer: VolunteerProfile,
    status: Extract<MissionStatus, 'en_route' | 'arrived' | 'searching' | 'child_found' | 'reuniting' | 'reunited'>,
    opts?: { note?: string; location?: LatLng },
  ): Promise<VolunteerMission>;
  cancel(missionId: string, byName: string, reason: string): Promise<VolunteerMission>;
  /** Adds a presigned frame URL and removes the S3 key. */
  present(mission: VolunteerMission): Promise<MissionView>;
}

const ACTIVE_STATUSES: MissionStatus[] = ['dispatched', 'accepted', 'en_route', 'arrived', 'searching', 'child_found', 'reuniting'];
const MISSION_TTL_SECONDS = 24 * 60 * 60;

/** Only these moves are accepted; every other status change is a 409. */
export const NEXT_STATUS: Record<MissionStatus, MissionStatus[]> = {
  dispatched: ['accepted', 'cancelled'],
  accepted: ['en_route', 'cancelled'],
  en_route: ['arrived', 'cancelled'],
  arrived: ['searching', 'cancelled'],
  searching: ['child_found', 'cancelled'],
  child_found: ['reuniting', 'cancelled'],
  reuniting: ['reunited', 'cancelled'],
  reunited: [],
  cancelled: [],
};

export function isActive(status: MissionStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

/** Canned children for the console's demo dispatch, so a board with several demos does not look cloned. */
const DEMO_CHILDREN: {
  portfolio: Portfolio;
  matchScore: number;
  attributes: VolunteerMission['attributes'];
}[] = [
  {
    portfolio: {
      language: 'en',
      clothing: [
        { item: 'puffer jacket', colour: 'red' },
        { item: 'jeans', colour: 'blue' },
        { item: 'sneakers', colour: 'white' },
      ],
      jacketColour: 'red',
      backpack: { present: true, colour: 'yellow' },
      heightCue: 'about 4 feet',
      approximateAge: '7 years',
      hair: 'black',
      otherDetails: ['holds a small toy elephant'],
      originalText:
        'About 7 years old, red puffer jacket, blue jeans, white sneakers, black hair, yellow backpack and a small toy elephant.',
    },
    matchScore: 91,
    attributes: [
      { name: 'jacket', expected: 'red puffer jacket', observed: 'red puffer jacket', match: true },
      { name: 'backpack', expected: 'yellow', observed: 'yellow', match: true },
      { name: 'age', expected: '7 years', observed: 'about 7', match: true },
    ],
  },
  {
    portfolio: {
      language: 'hi',
      clothing: [
        { item: 'raincoat', colour: 'green' },
        { item: 'trousers', colour: 'grey' },
        { item: 'boots', colour: 'red' },
      ],
      jacketColour: 'green',
      backpack: { present: false, colour: null },
      heightCue: 'comes up to an adult’s waist',
      approximateAge: '5 years',
      hair: 'brown curls',
      otherDetails: ['holds a stuffed rabbit', 'speaks Hindi'],
      originalText: 'About 5 years old, green raincoat, grey trousers, red boots, brown curly hair, carrying a stuffed rabbit.',
    },
    matchScore: 86,
    attributes: [
      { name: 'coat', expected: 'green raincoat', observed: 'green raincoat', match: true },
      { name: 'boots', expected: 'red', observed: 'red', match: true },
      { name: 'hair', expected: 'brown curls', observed: 'curly brown', match: true },
    ],
  },
  {
    portfolio: {
      language: 'en',
      clothing: [
        { item: 'hoodie', colour: 'navy' },
        { item: 'shorts', colour: 'black' },
        { item: 'glasses', colour: null },
      ],
      jacketColour: 'navy',
      backpack: { present: true, colour: 'blue' },
      heightCue: 'about 4 and a half feet',
      approximateAge: '9 years',
      hair: 'short',
      otherDetails: ['wears glasses', 'orange cap'],
      originalText: 'About 9 years old, navy hoodie, black shorts, blue backpack, glasses and an orange cap.',
    },
    matchScore: 88,
    attributes: [
      { name: 'hoodie', expected: 'navy', observed: 'navy hoodie', match: true },
      { name: 'backpack', expected: 'blue', observed: 'blue', match: true },
      { name: 'glasses', expected: 'yes', observed: 'yes', match: true },
    ],
  },
];

/** The volunteer identity is the SHA-256 of the bearer token: only the hash is ever stored. */
export function tokenId(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function newVolunteerToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Constant-time access-code check (both sides hashed, so lengths do not leak). */
export function accessCodeMatches(expected: string, provided: string): boolean {
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(a, b);
}

function missionFromItem(item: Record<string, unknown>): VolunteerMission {
  const { pk: _pk, sk: _sk, ...rest } = item;
  const m = rest as unknown as VolunteerMission & { history?: MissionEvent[] };
  return { ...m, history: m.history ?? [] };
}

export function createVolunteerService(deps: {
  docs: ddb.DynamoDBDocumentClient;
  s3: s3.S3Client;
  aws: AwsConfig;
  detection: DetectionConfig;
  now?: () => Date;
}): VolunteerService {
  const TableName = deps.aws.tables.volunteers;
  if (!TableName) throw new Error('config/aws.json tables.volunteers is required for the volunteer service');
  const now = deps.now ?? (() => new Date());
  const nowIso = () => now().toISOString();
  const nowSeconds = () => Math.floor(now().getTime() / 1000);
  const profilePk = (volunteerId: string) => `VOLUNTEER#${volunteerId}`;

  async function loadProfile(volunteerId: string): Promise<VolunteerProfile | undefined> {
    const res = await deps.docs.send(new ddb.GetCommand({ TableName, Key: { pk: profilePk(volunteerId), sk: 'PROFILE' }, ConsistentRead: true }));
    if (!res.Item) return undefined;
    const { pk: _pk, sk: _sk, ...profile } = res.Item;
    return profile as unknown as VolunteerProfile;
  }

  async function requireMission(missionId: string): Promise<VolunteerMission> {
    const res = await deps.docs.send(new ddb.GetCommand({ TableName, Key: { pk: 'MISSION', sk: missionId }, ConsistentRead: true }));
    if (!res.Item) throw new AppError(404, 'mission_not_found', 'Mission not found');
    return missionFromItem(res.Item);
  }

  const event = (status: MissionStatus, byName?: string, note?: string, location?: LatLng): MissionEvent => ({
    at: nowIso(),
    status,
    ...(byName ? { byName } : {}),
    ...(note ? { note } : {}),
    ...(location ? { location } : {}),
  });

  return {
    async register(input) {
      const token = newVolunteerToken();
      const volunteerId = tokenId(token);
      const at = nowIso();
      const profile: VolunteerProfile = {
        volunteerId,
        name: input.name,
        phone: input.phone,
        role: input.role,
        availability: 'available',
        createdAt: at,
        lastSeenAt: at,
      };
      await deps.docs.send(
        new ddb.PutCommand({
          TableName,
          Item: { pk: profilePk(volunteerId), sk: 'PROFILE', ...profile },
          ConditionExpression: 'attribute_not_exists(pk)',
        }),
      );
      logger.info('volunteer registered', { volunteerId, role: input.role });
      return { volunteer: profile, token };
    },

    authenticate(token) {
      return loadProfile(tokenId(token));
    },

    async updateProfile(volunteerId, patch) {
      const sets = ['lastSeenAt = :seen'];
      const values: Record<string, unknown> = { ':seen': nowIso() };
      const names: Record<string, string> = {};
      if (patch.availability) {
        sets.push('#availability = :availability');
        names['#availability'] = 'availability';
        values[':availability'] = patch.availability;
      }
      if (patch.lastLocation) {
        sets.push('lastLocation = :location');
        values[':location'] = patch.lastLocation;
      }
      const res = await deps.docs.send(
        new ddb.UpdateCommand({
          TableName,
          Key: { pk: profilePk(volunteerId), sk: 'PROFILE' },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: 'attribute_exists(pk)',
          ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      const { pk: _pk, sk: _sk, ...profile } = res.Attributes!;
      return profile as unknown as VolunteerProfile;
    },

    async listVolunteers() {
      const out: VolunteerProfile[] = [];
      let ExclusiveStartKey: Record<string, unknown> | undefined;
      do {
        const res: ddb.ScanCommandOutput = await deps.docs.send(
          new ddb.ScanCommand({
            TableName,
            FilterExpression: 'begins_with(pk, :v) AND sk = :profile',
            ExpressionAttributeValues: { ':v': 'VOLUNTEER#', ':profile': 'PROFILE' },
            ExclusiveStartKey,
          }),
        );
        for (const item of res.Items ?? []) {
          const { pk: _pk, sk: _sk, ...profile } = item;
          out.push(profile as unknown as VolunteerProfile);
        }
        ExclusiveStartKey = res.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return out.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    },

    async dispatch(input) {
      const missionId = crypto.randomUUID();
      const at = nowIso();
      let frameKey: string | undefined;
      if (input.sourceFrameKey) {
        frameKey = `volunteer/${missionId}/match.jpg`;
        try {
          const encoded = input.sourceFrameKey.split('/').map(encodeURIComponent).join('/');
          await deps.s3.send(
            new s3.CopyObjectCommand({
              Bucket: deps.aws.bucket,
              Key: frameKey,
              CopySource: `${deps.aws.bucket}/${encoded}`,
              ContentType: 'image/jpeg',
              MetadataDirective: 'REPLACE',
            }),
          );
        } catch (err) {
          // The mission still goes out; the app shows the description without a photo.
          logger.error('could not copy the match frame for the volunteer mission', { missionId, error: describeError(err) });
          frameKey = undefined;
        }
      }
      const mission: VolunteerMission = {
        missionId,
        caseId: input.caseId,
        alertId: input.alertId,
        status: 'dispatched',
        createdAt: at,
        updatedAt: at,
        child: {
          portfolio: input.portfolio,
          zoneId: input.zoneId,
          zoneLabel: input.zoneLabel,
          zoneLabelHi: input.zoneLabelHi,
          lastSeen: input.lastSeen,
        },
        matchScore: input.matchScore,
        reasoning: input.reasoning,
        attributes: input.attributes,
        frameKey,
        location: input.location ?? null,
        locationReason: input.locationReason,
        capturedAt: input.capturedAt,
        history: [event('dispatched')],
        expiresAt: nowSeconds() + MISSION_TTL_SECONDS,
      };
      await deps.docs.send(
        new ddb.PutCommand({ TableName, Item: { pk: 'MISSION', sk: missionId, ...mission }, ConditionExpression: 'attribute_not_exists(sk)' }),
      );
      logger.info('volunteer mission dispatched', { missionId, caseId: input.caseId, alertId: input.alertId });
      return mission;
    },

    async createDemoMission(input = {}) {
      const missionId = crypto.randomUUID();
      const at = nowIso();
      const center = input.center ?? { lat: 26.9124, lng: 75.7873 };
      const demo = DEMO_CHILDREN[(input.variantIndex ?? Math.floor(Math.random() * DEMO_CHILDREN.length)) % DEMO_CHILDREN.length];
      const mission: VolunteerMission = {
        missionId,
        caseId: 'demo-case',
        alertId: 'demo-alert',
        status: 'dispatched',
        createdAt: at,
        updatedAt: at,
        child: {
          portfolio: demo.portfolio,
          zoneId: input.zoneId ?? 'main-gate',
          zoneLabel: input.zoneLabel ?? 'Main Gate',
          zoneLabelHi: input.zoneLabelHi ?? 'मुख्य द्वार',
          lastSeen: center,
        },
        matchScore: demo.matchScore,
        reasoning:
          'The clothing, backpack and approximate age match the Portfolio. The estimated location is the main gate.',
        attributes: demo.attributes,
        location: {
          lat: center.lat,
          lng: center.lng,
          errorRadiusMeters: 25,
          droneId: 'demo-drone',
          droneAltitudeMeters: 40,
          estimatedAt: at,
        },
        capturedAt: at,
        history: [event('dispatched')],
        demo: true,
        expiresAt: nowSeconds() + MISSION_TTL_SECONDS,
      };
      await deps.docs.send(new ddb.PutCommand({ TableName, Item: { pk: 'MISSION', sk: missionId, ...mission } }));
      logger.info('demo volunteer mission created', { missionId });
      return mission;
    },

    async listMissions(opts = {}) {
      const items: VolunteerMission[] = [];
      let ExclusiveStartKey: Record<string, unknown> | undefined;
      do {
        const res: ddb.QueryCommandOutput = await deps.docs.send(
          new ddb.QueryCommand({
            TableName,
            KeyConditionExpression: 'pk = :pk',
            ExpressionAttributeValues: { ':pk': 'MISSION' },
            ExclusiveStartKey,
          }),
        );
        items.push(...(res.Items ?? []).map(missionFromItem));
        ExclusiveStartKey = res.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      const unexpired = items.filter((m) => (m.expiresAt ?? 0) > nowSeconds());
      const shown = opts.includeEnded ? unexpired : unexpired.filter((m) => isActive(m.status));
      return shown.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    getMission: requireMission,

    async claim(missionId, volunteer) {
      const at = nowIso();
      try {
        const res = await deps.docs.send(
          new ddb.UpdateCommand({
            TableName,
            Key: { pk: 'MISSION', sk: missionId },
            UpdateExpression:
              'SET #status = :accepted, claimedBy = :by, updatedAt = :at, history = list_append(if_not_exists(history, :empty), :event)',
            ConditionExpression: 'attribute_exists(sk) AND #status = :dispatched AND attribute_not_exists(claimedBy)',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':accepted': 'accepted',
              ':dispatched': 'dispatched',
              ':by': { volunteerId: volunteer.volunteerId, name: volunteer.name, phone: volunteer.phone, role: volunteer.role },
              ':at': at,
              ':empty': [],
              ':event': [event('accepted', volunteer.name)],
            },
            ReturnValues: 'ALL_NEW',
          }),
        );
        logger.info('volunteer mission claimed', { missionId, volunteerId: volunteer.volunteerId });
        return missionFromItem(res.Attributes!);
      } catch (err) {
        if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
          const current = await requireMission(missionId);
          throw new AppError(409, 'mission_taken', `Mission is ${current.status}${current.claimedBy ? ` (accepted by ${current.claimedBy.name})` : ''}`);
        }
        throw err;
      }
    },

    async advance(missionId, volunteer, status, opts = {}) {
      const mission = await requireMission(missionId);
      if (mission.claimedBy?.volunteerId !== volunteer.volunteerId) {
        throw new AppError(403, 'not_your_mission', 'Only the volunteer who accepted this mission can update it');
      }
      if (!NEXT_STATUS[mission.status].includes(status)) {
        throw new AppError(409, 'invalid_transition', `Cannot go from ${mission.status} to ${status}`);
      }
      const sets = ['#status = :to', 'updatedAt = :at', 'history = list_append(if_not_exists(history, :empty), :event)'];
      const values: Record<string, unknown> = {
        ':to': status,
        ':from': mission.status,
        ':at': nowIso(),
        ':empty': [],
        ':event': [event(status, volunteer.name, opts.note, opts.location)],
      };
      const names: Record<string, string> = { '#status': 'status' };
      if (status === 'child_found') {
        sets.push('#found = :found');
        names['#found'] = 'found';
        values[':found'] = {
          at: nowIso(),
          byName: volunteer.name,
          note: opts.note ?? 'Child found',
          ...(opts.location ? { location: opts.location } : {}),
        };
      }
      if (status === 'reunited') {
        sets.push('#reunited = :reunited');
        names['#reunited'] = 'reunited';
        values[':reunited'] = { at: nowIso(), byName: volunteer.name, note: opts.note ?? 'Handed over to the guardian' };
      }
      try {
        const res = await deps.docs.send(
          new ddb.UpdateCommand({
            TableName,
            Key: { pk: 'MISSION', sk: missionId },
            UpdateExpression: `SET ${sets.join(', ')}`,
            ConditionExpression: 'attribute_exists(sk) AND #status = :from AND claimedBy.volunteerId = :me',
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: { ...values, ':me': volunteer.volunteerId },
            ReturnValues: 'ALL_NEW',
          }),
        );
        logger.info('volunteer mission updated', { missionId, status, volunteerId: volunteer.volunteerId });
        return missionFromItem(res.Attributes!);
      } catch (err) {
        if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
          throw new AppError(409, 'conflict', 'The mission changed in the meantime, reload and try again');
        }
        throw err;
      }
    },

    async cancel(missionId, byName, reason) {
      const mission = await requireMission(missionId);
      if (!isActive(mission.status)) throw new AppError(409, 'mission_ended', `Mission is already ${mission.status}`);
      try {
        const res = await deps.docs.send(
          new ddb.UpdateCommand({
            TableName,
            Key: { pk: 'MISSION', sk: missionId },
            UpdateExpression:
              'SET #status = :cancelled, updatedAt = :at, history = list_append(if_not_exists(history, :empty), :event)',
            ConditionExpression: 'attribute_exists(sk) AND #status = :from',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':cancelled': 'cancelled',
              ':from': mission.status,
              ':at': nowIso(),
              ':empty': [],
              ':event': [event('cancelled', byName, reason)],
            },
            ReturnValues: 'ALL_NEW',
          }),
        );
        logger.info('volunteer mission cancelled', { missionId, byName });
        return missionFromItem(res.Attributes!);
      } catch (err) {
        if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
          throw new AppError(409, 'conflict', 'The mission changed in the meantime, reload and try again');
        }
        throw err;
      }
    },

    async present(mission) {
      const { frameKey, ...rest } = mission;
      if (!frameKey) return rest;
      try {
        const { url, expiresInSeconds } = await presign(
          deps.s3,
          new s3.GetObjectCommand({ Bucket: deps.aws.bucket, Key: frameKey }),
          { configuredSeconds: deps.detection.presignedUrlSeconds },
        );
        return { ...rest, frameUrl: url, frameUrlExpiresInSeconds: expiresInSeconds };
      } catch (err) {
        logger.warn('could not presign a volunteer mission frame', { missionId: mission.missionId, error: describeError(err) });
        return rest;
      }
    },
  };
}
