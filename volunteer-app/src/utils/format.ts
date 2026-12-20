/** Small formatting helpers shared by the screens. */

export function timeAgo(iso?: string): string {
  if (!iso) return '';
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

export function clockTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return 'Still up';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** Great-circle distance in metres. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function shortDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** "red puffer jacket, blue jeans" from a Portfolio's clothing. */
export function clothingSummary(clothing: { item: string; colour: string | null }[]): string {
  return clothing.map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ');
}

/** "About 7 years · red puffer jacket, blue jeans". `maxClothing` keeps compact cards short. */
export function childHeadline(
  portfolio: { approximateAge: string | null; clothing: { item: string; colour: string | null }[] },
  maxClothing = 2,
): string {
  const age = portfolio.approximateAge ? `About ${portfolio.approximateAge.replace(/^about\s+/i, '')}` : 'Child';
  const clothes = clothingSummary(portfolio.clothing.slice(0, maxClothing));
  return clothes ? `${age} · ${clothes}` : age;
}

/** Google Maps deep link that works on Android, iOS and web. */
export function mapsUrl(lat: number, lng: number, label?: string): string {
  const query = `${lat},${lng}${label ? ` (${encodeURIComponent(label)})` : ''}`;
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}
