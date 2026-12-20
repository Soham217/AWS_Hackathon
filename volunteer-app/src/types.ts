/** API types, mirroring backend/src/services/volunteerService.ts and the venue endpoint. */

export type VolunteerRole = 'volunteer' | 'security' | 'medic';
export type VolunteerAvailability = 'available' | 'busy' | 'off';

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

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Portfolio {
  language: 'en' | 'hi';
  clothing: { item: string; colour: string | null }[];
  jacketColour: string | null;
  backpack: { present: boolean | null; colour: string | null };
  heightCue: string | null;
  approximateAge: string | null;
  hair: string | null;
  otherDetails: string[];
  originalText: string;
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

export interface MissionEvent {
  at: string;
  status: MissionStatus;
  byName?: string;
  note?: string;
  location?: LatLng;
}

export interface AlertLocation extends LatLng {
  errorRadiusMeters: number;
  droneId: string;
  droneAltitudeMeters: number;
  estimatedAt: string;
}

export interface Mission {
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
  frameUrl?: string;
  frameUrlExpiresInSeconds?: number;
  location?: AlertLocation | null;
  locationReason?: string;
  capturedAt?: string;
  claimedBy?: { volunteerId: string; name: string; phone: string; role: VolunteerRole };
  found?: { at: string; byName: string; note: string; location?: LatLng };
  reunited?: { at: string; byName: string; note: string };
  history: MissionEvent[];
  demo?: boolean;
  expiresAt: number;
}

export interface Zone {
  id: string;
  label: { en: string; hi: string };
  center: LatLng;
  bounds: { south: number; west: number; north: number; east: number };
}

export interface Venue {
  venue: string;
  zones: Zone[];
  reunificationPoint?: { zoneId: string; label: { en: string; hi: string } } & LatLng;
}

export interface Session {
  token: string;
  volunteer: VolunteerProfile;
}
