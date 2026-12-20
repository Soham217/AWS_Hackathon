/**
 * Loads the Mappls Web Maps SDK (v3) once, using the key from VITE_MAPPLS_KEY, and resolves when the
 * `window.mappls` global is ready. React components must wait for it before calling `new mappls.Map(...)`.
 * Rejects with a clear error when the script cannot load (bad key, no network) instead of waiting forever.
 */
import { env } from './env';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    mappls: any;
  }
}

const SDK_URL = 'https://sdk.mappls.com/map/sdk/web?v=3.0&access_token=';
const LOAD_TIMEOUT_MS = 20_000;

let loading: Promise<void> | null = null;

export function mapplsReady(): Promise<void> {
  if (window.mappls) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const fail = (reason: string) => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      loading = null; // allow a retry on the next call
      reject(new Error(`Mappls SDK failed to load: ${reason}. Check VITE_MAPPLS_KEY in frontend/.env.local and the key's allowed domains.`));
    };
    const script = document.createElement('script');
    script.src = SDK_URL + encodeURIComponent(env.mapplsKey);
    script.async = true;
    script.onerror = () => fail('the script request failed');
    document.head.appendChild(script);
    const poll = window.setInterval(() => {
      if (window.mappls) {
        window.clearInterval(poll);
        window.clearTimeout(timeout);
        resolve();
      }
    }, 50);
    const timeout = window.setTimeout(() => fail(`not ready after ${LOAD_TIMEOUT_MS / 1000} s`), LOAD_TIMEOUT_MS);
  });
  return loading;
}

/*
 * Facts about the Mappls Web SDK v3 that the map components rely on (checked against the live SDK):
 * - `new mappls.Map(id, options)` needs the container's element id as a string; a DOM element is rejected.
 * - Events are registered on the object: `map.addListener('load' | 'click', fn)`, `marker.addListener('dragend', fn)`.
 *   There is no global `mappls.addListener`.
 * - A map click event carries `e.lngLat` ({ lat, lng } numbers). `marker.getPosition()` returns { lat, lng } numbers.
 * - Markers and maps have `.remove()`. Polygons, polylines and circles are removed with `mappls.remove({ map, layer })`.
 */

let containerSeq = 0;

/** Returns the container's id, giving it a unique one first if it has none (the SDK accepts only ids). */
export function mapContainerId(el: HTMLElement): string {
  if (!el.id) el.id = `mappls-map-${++containerSeq}`;
  return el.id;
}

/** Removes a polygon, polyline, circle or marker from the map. Safe to call on layers that are already gone. */
export function removeLayer(map: any, layer: any): void {
  if (!map || !layer) return;
  try {
    if (typeof layer.remove === 'function') layer.remove();
    else window.mappls?.remove({ map, layer });
  } catch {
    // The layer or map was already removed.
  }
}

/** Tears down a map created with `new mappls.Map`. */
export function removeMap(map: any): void {
  try {
    map?.remove?.();
  } catch {
    // Already removed.
  }
}
