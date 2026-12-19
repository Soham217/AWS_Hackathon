export interface AuditEntry {
  caseId: string;
  timestamp: string;
  eventId: string;
  actor: string;
  action: string;
  details: Record<string, string | number | boolean | null>;
  expiresAt: number;
}

const LABELS: Record<string, string> = {
  case_created: 'Case created',
  case_viewed: 'Case viewed',
  alerts_listed: 'Match Alerts listed',
  alert_dismissed: 'Match Alert dismissed',
  alert_confirmed: 'Match Alert confirmed',
  case_closed: 'Case closed (found elsewhere)',
  case_timed_out: 'Case timed out',
  notification_sent: 'Notification',
  case_data_deleted: 'Case data deleted',
};

/** One line for the Activity list. Shows ids, statuses and channels only (the log holds no personal data). */
export function describeAudit(e: AuditEntry): string {
  const base = LABELS[e.action] ?? e.action.replace(/_/g, ' ');
  const d = e.details;
  if (e.action === 'notification_sent' && d.channel) return `${base}: ${String(d.channel).replace(/_/g, ' ')} ${String(d.outcome ?? '')}${d.errorCode ? ` (${String(d.errorCode)})` : ''}`.trim();
  if (e.action === 'case_data_deleted') return `${base}: ${d.ok ? 'all steps ok' : 'some steps failed'}`;
  return base;
}