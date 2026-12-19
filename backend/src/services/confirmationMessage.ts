import type { Portfolio } from './portfolioSchema';
import type { AlertLocation } from './alertService';

/** Everything the Confirmation email needs. No photo, no Parent email. */
export interface MessageInput {
  caseId: string;
  portfolio: Portfolio;
  zoneLabel?: { en: string; hi: string };
  location?: AlertLocation | null;
  matchScore: number;
  /** When the Central Coordinator confirmed. */
  confirmedAt: Date;
  /** When the drone captured the frame, if the alert carries it. */
  capturedAt?: string;
  /** Presigned GET link to the confirmed annotated frame, or undefined when the frame could not be kept. */
  frameUrl?: string;
  frameUrlSeconds?: number;
}

export interface BuiltMessage {
  /** At most 100 characters, plain ASCII (SNS rule). */
  subject: string;
  text: string;
  html: string;
}

export const SUBJECT = 'SafeHaven Aerial: missing child match confirmed';

export function istString(d: Date): string {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const p = Object.fromEntries(f.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} IST`;
}

export function mapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

/** One readable line per Portfolio field the Parent gave. Values are English; null fields are left out. */
export function describePortfolio(p: Portfolio): string[] {
  const lines: string[] = [];
  if (p.approximateAge) lines.push(`Age: ${p.approximateAge}`);
  if (p.heightCue) lines.push(`Height: ${p.heightCue}`);
  if (p.hair) lines.push(`Hair: ${p.hair}`);
  if (p.clothing.length) lines.push(`Clothing: ${p.clothing.map((c) => (c.colour ? `${c.colour} ${c.item}` : c.item)).join(', ')}`);
  if (p.jacketColour) lines.push(`Jacket: ${p.jacketColour}`);
  if (p.backpack.present === true) lines.push(`Backpack: ${p.backpack.colour ?? 'yes'}`);
  if (p.backpack.present === false) lines.push('Backpack: none');
  if (p.otherDetails.length) lines.push(`Other: ${p.otherDetails.join(', ')}`);
  return lines.length ? lines : ['No description details were recorded.'];
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Builds the Confirmation message once; SES uses text and html, SNS uses text and subject. */
export function buildConfirmationMessage(m: MessageInput): BuiltMessage {
  const desc = describePortfolio(m.portfolio);
  const rows: [string, string][] = [
    ['Case', m.caseId],
    ['Zone', m.zoneLabel ? `${m.zoneLabel.en} (${m.zoneLabel.hi})` : 'not given'],
  ];
  if (m.location) {
    rows.push(['Estimated location', `${m.location.lat.toFixed(6)}, ${m.location.lng.toFixed(6)} (about ${Math.round(m.location.errorRadiusMeters)} m)`]);
    rows.push(['Map', mapsLink(m.location.lat, m.location.lng)]);
  } else {
    rows.push(['Estimated location', 'not available for this sighting']);
  }
  rows.push(['Confirmed at', `${m.confirmedAt.toISOString()} / ${istString(m.confirmedAt)}`]);
  if (m.capturedAt) {
    const d = new Date(m.capturedAt);
    if (!Number.isNaN(d.getTime())) rows.push(['Frame captured at', `${d.toISOString()} / ${istString(d)}`]);
  }
  rows.push(['Match confidence', `${Math.round(m.matchScore)} / 100`]);
  const frameNote = m.frameUrl
    ? `Annotated frame (link expires in ${Math.max(1, Math.round((m.frameUrlSeconds ?? 0) / 60))} minutes): ${m.frameUrl}`
    : 'Annotated frame: not available (it could not be kept).';
  const reminder = 'A person at the event, the Central Coordinator, reviewed this match and confirmed it. It is not an automatic decision.';
  const retention = 'Case data was deleted after this message. The frame link stops working within 24 hours.';

  const text = [
    'A missing child has been found.',
    '',
    'Description',
    ...desc.map((l) => `  ${l}`),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    frameNote,
    '',
    reminder,
    retention,
  ].join('\n');

  const html =
    `<html><body style="font-family:sans-serif"><h2>A missing child has been found</h2>` +
    `<h3>Description</h3><ul>${desc.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` +
    `<table cellpadding="4">${rows
      .map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${/^https:\/\//.test(v) ? `<a href="${escapeHtml(v)}">${escapeHtml(v)}</a>` : escapeHtml(v)}</td></tr>`)
      .join('')}</table>` +
    `<p>${m.frameUrl ? `<a href="${escapeHtml(m.frameUrl)}">Annotated frame</a> (link expires in ${Math.max(1, Math.round((m.frameUrlSeconds ?? 0) / 60))} minutes)` : 'Annotated frame: not available (it could not be kept).'}</p>` +
    `<p><b>${escapeHtml(reminder)}</b></p><p>${escapeHtml(retention)}</p></body></html>`;

  return { subject: SUBJECT, text, html };
}
