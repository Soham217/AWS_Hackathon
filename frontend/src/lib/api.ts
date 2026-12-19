import axios from 'axios';
import { getAccessToken } from './auth';
import { env } from './env';

/** Shared API client. Adds the Central Coordinator's token when signed in; Parent calls work without one. */
export const api = axios.create({ baseURL: `${env.apiBaseUrl}/api`, timeout: 180_000 });

api.interceptors.request.use(async (config) => {
  const token = await getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Extracts the backend's `{ error: { message } }`, or a network error, as readable text. */
export function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const msg = (err.response?.data as { error?: { message?: string } } | undefined)?.error?.message;
    return msg ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function isUnauthorized(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 401;
}
