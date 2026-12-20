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

/** Uploads photos directly through the backend (avoids S3 CORS issues with presigned URLs). */
export async function uploadPhotos(created: CreatedReport, photos: Blob[]): Promise<void> {
  const headers = { 'x-upload-token': created.uploadToken };
  const base = `/cases/${created.caseId}/photos`;

  const formData = new FormData();
  for (const [i, photo] of photos.entries()) {
    formData.append('photos', photo, `photo_${i}.${photo.type.split('/')[1] ?? 'jpg'}`);
  }

  await api.post(`${base}/upload`, formData, {
    headers: { ...headers, 'Content-Type': 'multipart/form-data' },
  });
}

/** Maps an API or network error to a key of the Parent-facing messages. Server text is never shown. */
export function failureKind(err: unknown): 'network' | 'rateLimited' | 'failed' {
  if (!axios.isAxiosError(err) || !err.response) return 'network';
  return err.response.status === 429 ? 'rateLimited' : 'failed';
}
