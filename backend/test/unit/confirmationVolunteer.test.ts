import { describe, expect, it } from 'vitest';
import type ddb = require('@aws-sdk/lib-dynamodb');
import type s3 = require('@aws-sdk/client-s3');
import { createConfirmationHandler } from '../../src/services/confirmationHandler';
import type { Case } from '../../src/services/caseService';
import type { DispatchInput } from '../../src/services/volunteerService';
import type { Zone } from '../../src/utils/zones';

/**
 * The Confirmation -> volunteer dispatch hook without AWS: the handler still copies the frame,
 * snapshots the Portfolio and dispatches the mission before deletion, and a dispatch failure is
 * reported as one more independent channel result.
 */
const portfolio: Case['portfolio'] = {
  language: 'en',
  clothing: [{ item: 'puffer jacket', colour: 'red' }],
  jacketColour: 'red',
  backpack: { present: true, colour: 'yellow' },
  heightCue: 'about 4 feet',
  approximateAge: '7 years',
  hair: 'black',
  otherDetails: [],
  originalText: 'red jacket, yellow backpack',
};

const caseItem: Case = {
  caseId: 'case-1',
  status: 'open',
  createdAt: new Date().toISOString(),
  language: 'en',
  zone: 'main-gate',
  lastSeen: { lat: 26.9124, lng: 75.7873 },
  portfolio,
  expiresAt: 0,
};

const zone: Zone = {
  id: 'main-gate',
  label: { en: 'Main Gate', hi: 'मुख्य द्वार' },
  center: { lat: 26.9124, lng: 75.7873 },
  bounds: { south: 26.9115, west: 75.7862, north: 26.9133, east: 75.7884 },
};

const alert = {
  annotatedFrameKey: 'cases/case-1/annotated/alert-1.jpg',
  matchScore: 87,
  reasoning: 'red jacket and yellow backpack match',
  attributes: [{ name: 'jacket', expected: 'red', observed: 'red', match: true }],
  capturedAt: '2026-01-01T00:00:00.000Z',
  location: { lat: 26.9125, lng: 75.7874, errorRadiusMeters: 12, droneId: 'drone-1', droneAltitudeMeters: 40, estimatedAt: '2026-01-01T00:00:00.000Z' },
};

function build(dispatch: (input: DispatchInput) => Promise<{ missionId: string }> = async () => ({ missionId: 'mission-1' })) {
  const copied: string[] = [];
  const dispatched: DispatchInput[] = [];
  const handler = createConfirmationHandler({
    docs: { send: async () => ({ Item: alert }) } as unknown as ddb.DynamoDBDocumentClient,
    s3: {
      send: async (command: { input?: { Key?: string } }) => {
        if (command.input?.Key) copied.push(command.input.Key);
        return {};
      },
    } as unknown as s3.S3Client,
    aws: { bucket: 'test-bucket', tables: { matchAlerts: 'alerts' } } as never,
    detection: { presignedUrlSeconds: 600 } as never,
    cases: { get: async () => caseItem } as never,
    zones: [zone],
    security: { notify: async () => ({ messageId: 'sns-1' }) },
    parent: { ready: { ok: false, reason: 'sender not configured' }, notify: async () => ({ messageId: 'ses-1' }) },
    announcements: { announce: async () => ({ status: 'ok', text: 'अनाउंसमेंट', mimeType: 'audio/mpeg', audioBase64: 'AAAA' }) } as never,
    deletion: {
      deleteCase: async () => ({
        ok: true,
        s3: { status: 'ok', deletedObjects: 1 },
        collection: { status: 'ok', deleted: true },
        sightings: { status: 'ok', deletedRows: 1 },
        matchAlerts: { status: 'ok', deletedRows: 1 },
        tombstone: { status: 'ok' },
      }),
    } as never,
    volunteers: {
      dispatch: async (input: DispatchInput) => {
        dispatched.push(input);
        return dispatch(input);
      },
    } as never,
    audit: { record: async () => undefined } as never,
  });
  return { handler, copied, dispatched };
}

describe('Confirmation dispatches the volunteer mission', () => {
  it('copies the match frame and snapshots the child before the Case is deleted', async () => {
    const { handler, copied, dispatched } = build();
    const outcome = await handler.onConfirmed({ caseId: 'case-1', alertId: 'alert-1' });
    if (!outcome) throw new Error('expected a ConfirmationOutcome');

    expect(outcome.volunteer).toEqual({ status: 'dispatched', missionId: 'mission-1' });
    expect(copied).toContain('confirmed/case-1/annotated.jpg');
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      caseId: 'case-1',
      alertId: 'alert-1',
      portfolio,
      zoneId: 'main-gate',
      zoneLabel: 'Main Gate',
      zoneLabelHi: 'मुख्य द्वार',
      lastSeen: { lat: 26.9124, lng: 75.7873 },
      matchScore: 87,
      sourceFrameKey: 'cases/case-1/annotated/alert-1.jpg',
    });
    // The other outputs still ran: a failing channel never hides the rest.
    expect(outcome.deletion.ok).toBe(true);
    expect(outcome.emails.security.status).toBe('sent');
    expect(outcome.emails.parent).toMatchObject({ status: 'skipped' });
  });

  it('reports a dispatch failure without failing the Confirmation', async () => {
    const { handler } = build(async () => {
      throw new Error('volunteer table unavailable');
    });
    const outcome = await handler.onConfirmed({ caseId: 'case-1', alertId: 'alert-1' });
    if (!outcome) throw new Error('expected a ConfirmationOutcome');
    expect(outcome.volunteer).toMatchObject({ status: 'failed' });
    expect((outcome.volunteer as { error: string }).error).toContain('volunteer table unavailable');
    expect(outcome.deletion.ok).toBe(true);
  });
});
