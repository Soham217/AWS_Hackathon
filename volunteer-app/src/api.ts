import { Platform } from 'react-native';
import type { Mission, MissionStatus, Venue, VolunteerAvailability, VolunteerProfile, VolunteerRole } from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Where the backend lives by default. A phone on the same Wi-Fi needs the laptop's LAN IP (editable in the app). */
export function defaultApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  if (Platform.OS === 'android') return 'http://10.0.2.2:3001';
  return 'http://localhost:3001';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  token?: string;
  timeoutMs?: number;
}

async function request<T>(baseUrl: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        accept: 'application/json',
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const aborted = err instanceof Error && err.name === 'AbortError';
    throw new ApiError(0, aborted ? 'timeout' : 'network', aborted ? 'The server took too long to answer' : 'Cannot reach the SafeHaven server');
  }
  clearTimeout(timer);
  const text = await response.text();
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  if (!response.ok) {
    const error = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new ApiError(response.status, error?.code ?? `http_${response.status}`, error?.message ?? `Request failed (${response.status})`);
  }
  return json as T;
}

export function createApi(baseUrl: string, token?: string) {
  const auth = token ? { token } : {};
  return {
    join: (input: { name: string; phone: string; role: VolunteerRole; accessCode: string }) =>
      request<{ token: string; volunteer: VolunteerProfile }>(baseUrl, '/api/volunteers/session', { method: 'POST', body: input }),

    me: () => request<{ volunteer: VolunteerProfile }>(baseUrl, '/api/volunteers/me', auth),

    updateProfile: (patch: { availability?: VolunteerAvailability; lastLocation?: { lat: number; lng: number } }) =>
      request<{ volunteer: VolunteerProfile }>(baseUrl, '/api/volunteers/me', { method: 'PATCH', body: patch, ...auth }),

    venue: () => request<Venue>(baseUrl, '/api/volunteer/venue', auth),

    missions: (includeEnded = false) => request<{ missions: Mission[] }>(baseUrl, `/api/volunteer/missions${includeEnded ? '?includeEnded=true' : ''}`, auth),

    mission: (id: string) => request<{ mission: Mission }>(baseUrl, `/api/volunteer/missions/${id}`, auth),

    claim: (id: string) => request<{ mission: Mission }>(baseUrl, `/api/volunteer/missions/${id}/claim`, { method: 'POST', ...auth }),

    advance: (id: string, status: MissionStatus, opts: { note?: string; location?: { lat: number; lng: number } } = {}) =>
      request<{ mission: Mission }>(baseUrl, `/api/volunteer/missions/${id}/status`, { method: 'POST', body: { status, ...opts }, ...auth }),
  };
}

export type Api = ReturnType<typeof createApi>;
