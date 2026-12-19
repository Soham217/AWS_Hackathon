import { describe, expect, it } from 'vitest';
import { describeAudit } from './auditLabels';
import type { AuditEntry } from './auditLabels';

const entry = (action: string, details: AuditEntry['details'] = {}): AuditEntry => ({ caseId: 'c', timestamp: '2025-01-01T00:00:00.000Z', eventId: 'e', actor: 'coordinator', action, details, expiresAt: 0 });

describe('describeAudit', () => {
  it('labels known actions', () => {
    expect(describeAudit(entry('alert_dismissed'))).toBe('Match Alert dismissed');
    expect(describeAudit(entry('case_timed_out'))).toBe('Case timed out');
  });
  it('shows the channel and outcome of a notification', () => {
    expect(describeAudit(entry('notification_sent', { channel: 'parent_email', outcome: 'error', errorCode: 'MessageRejected' }))).toBe('Notification: parent email error (MessageRejected)');
  });
  it('summarises deletion and falls back for unknown actions', () => {
    expect(describeAudit(entry('case_data_deleted', { ok: false }))).toBe('Case data deleted: some steps failed');
    expect(describeAudit(entry('something_new'))).toBe('something new');
  });
});