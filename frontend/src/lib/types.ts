/** Mirrors backend/src/services/portfolioSchema.ts and caseService.ts. */
export interface Portfolio {
  originalText: string;
  language: 'en' | 'hi';
  clothing: { item: string; colour: string | null }[];
  jacketColour: string | null;
  backpack: { present: boolean | null; colour: string | null };
  heightCue: string | null;
  approximateAge: string | null;
  hair: string | null;
  otherDetails: string[];
}

export type CaseStatus = 'open' | 'confirmed' | 'closed_found_elsewhere' | 'timed_out';

export interface Case {
  caseId: string;
  status: CaseStatus;
  createdAt: string;
  closedAt?: string;
  language: 'en' | 'hi';
  zone?: string;
  lastSeen?: { lat: number; lng: number };
  parentEmail?: string;
  portfolio: Portfolio;
  expiresAt: number;
}

export interface NewCaseRequest {
  description: string;
  languageHint?: 'en' | 'hi';
  zone?: string;
  lastSeen?: { lat: number; lng: number };
  parentEmail?: string;
}

export interface CreatedCase {
  caseId: string;
  status: CaseStatus;
  createdAt: string;
  portfolio: Portfolio;
}

/** Mirrors backend/src/services/alertService.ts (GET /api/alerts, GET /api/cases/:id/alerts). */
export interface AttributeReasoning {
  name: string;
  expected: string;
  observed: string;
  match: boolean | 'unknown';
}

export interface AlertLocation {
  lat: number;
  lng: number;
  errorRadiusMeters: number;
  droneId: string;
  droneAltitudeMeters: number;
  estimatedAt: string;
}

export interface MatchAlert {
  caseId: string;
  alertId: string;
  sightingId: string;
  matchScore: number;
  signals: { descriptionScore: number; faceSimilarity: number | null; faceUsed: boolean };
  reasoning: string;
  attributes: AttributeReasoning[];
  annotatedFrameUrl: string;
  annotatedFrameUrlExpiresInSeconds: number;
  videoTimestampSeconds: number;
  box?: { left: number; top: number; width: number; height: number };
  capturedAt?: string;
  /** Ticket 08: estimated ground location, or null with `locationReason`. */
  location?: AlertLocation | null;
  locationReason?: string;
  createdAt: string;
  status: 'pending' | 'confirmed' | 'dismissed';
  /** Ticket 09: when and by whom the Central Coordinator decided. */
  decidedAt?: string;
  decidedBy?: string;
}

/** Mirrors backend/src/services/confirmationHandler.ts (ticket 10): the result of the Confirmation outputs. */
export type Delivery =
  | { status: 'sent'; messageId?: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string };

export type AnnouncementResult =
  | { status: 'ok'; text: string; audioBase64: string; mimeType: string; voiceId: string }
  | { status: 'failed'; stage: 'compose' | 'speech'; error: string; text?: string };

type Step = { status: 'ok' } | { status: 'failed'; error: string };

export interface ConfirmationOutcome {
  emails: { security: Delivery; parent: Delivery };
  announcement: AnnouncementResult;
  confirmedFrame: { status: 'kept'; linkExpiresInSeconds: number } | { status: 'failed'; error: string };
  deletion: {
    ok: boolean;
    s3: Step;
    collection: Step;
    sightings: Step;
    matchAlerts: Step;
    tombstone: Step | { status: 'skipped'; reason: string };
  };
}

export interface ConfirmResponse {
  caseId: string;
  alertId: string;
  status: 'confirmed';
  outcome?: ConfirmationOutcome;
  outcomeError?: string;
}

/** Mirrors backend/src/services/volunteerService.ts (volunteer app + console board). */
export type VolunteerRole = 'volunteer' | 'security' | 'medic';
export type VolunteerAvailability = 'available' | 'busy' | 'off';
export type MissionStatus = 'dispatched' | 'accepted' | 'en_route' | 'arrived' | 'searching' | 'child_found' | 'reuniting' | 'reunited' | 'cancelled';

export interface VolunteerProfile {
  volunteerId: string;
  name: string;
  phone: string;
  role: VolunteerRole;
  availability: VolunteerAvailability;
  createdAt: string;
  lastSeenAt: string;
  lastLocation?: { lat: number; lng: number };
}

export interface VolunteerMission {
  missionId: string;
  caseId: string;
  alertId: string;
  status: MissionStatus;
  createdAt: string;
  updatedAt: string;
  child: { portfolio: Portfolio; zoneId?: string; zoneLabel?: string; zoneLabelHi?: string; lastSeen?: { lat: number; lng: number } };
  matchScore: number;
  reasoning: string;
  attributes: AttributeReasoning[];
  frameUrl?: string;
  location?: AlertLocation | null;
  claimedBy?: { volunteerId: string; name: string; phone: string; role: VolunteerRole };
  found?: { at: string; byName: string; note: string; location?: { lat: number; lng: number } };
  reunited?: { at: string; byName: string; note: string };
  history: { at: string; status: MissionStatus; byName?: string; note?: string }[];
  demo?: boolean;
  expiresAt: number;
}
