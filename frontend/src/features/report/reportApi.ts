import axios from 'axios';
import { api } from '../../lib/api';
import type { Portfolio } from '../../lib/types';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Zone {
  id: string;
  label: { en: string; hi: string };
  center: LatLng;
}

export interface SubmitCase {
  portfolio: Portfolio;
  zone?: string;
  lastSeen?: LatLng;
  parentEmail?: string;
}

export interface CreatedReport {
  caseId: string;
  portfolio: Portfolio;
  /** Shown once by the API. Required for this Parent's photo calls. */
  uploadToken: string;
}

export const MAX_PHOTOS = 5;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export async function fetchZones(): Promise<Zone[]> {
  return (await api.get<{ zones: Zone[] }>('/zones')).data.zones;
}

export async function extractPortfolio(description: string, languageHint: 'en' | 'hi'): Promise<Portfolio> {
  return (await api.post<{ portfolio: Portfolio }>('/cases/extract', { description, languageHint })).data.portfolio;
}

export async function submitCase(body: SubmitCase): Promise<CreatedReport> {
  return (await api.post<CreatedReport>('/cases', body)).data;
}

/** Requests presigned URLs, PUTs each photo straight to the private bucket, then asks the API to verify and record them. */
export async function uploadPhotos(created: CreatedReport, photos: Blob[]): Promise<void> {
  const headers = { 'x-upload-token': created.uploadToken };
  const base = `/cases/${created.caseId}/photos`;
  const { uploads } = (
    await api.post<{ uploads: { key: string; url: string; contentType: string }[] }>(
      `${base}/upload-urls`,
      { photos: photos.map((p) => ({ contentType: p.type, size: p.size })) },
      { headers },
    )
  ).data;
  for (const [i, u] of uploads.entries()) {
    // Plain fetch: the S3 URL must not receive the app's Authorization header.
    const res = await fetch(u.url, { method: 'PUT', headers: { 'content-type': u.contentType }, body: photos[i] });
    if (!res.ok) throw new Error(`photo upload failed (${res.status})`);
  }
  await api.post(`${base}/complete`, { keys: uploads.map((u) => u.key) }, { headers });
}

/** Maps an API or network error to a key of the Parent-facing messages. Server text is never shown. */
export function failureKind(err: unknown): 'network' | 'rateLimited' | 'failed' {
  if (!axios.isAxiosError(err) || !err.response) return 'network';
  return err.response.status === 429 ? 'rateLimited' : 'failed';
}
