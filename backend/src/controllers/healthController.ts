import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';
import type { LlmInfo } from '../services/llm';

export interface HealthInfo {
  /** Which model provider and model are in use (ADR 0004). Shown in the console footer. */
  llm?: LlmInfo;
  /** Active transcription provider name, when known. */
  transcriptionProvider?: string;
}

export function createHealthController(audit: AuditService, info: HealthInfo = {}) {
  return {
    health(_req: Request, res: Response): void {
      // auditWriteFailures: audit writes that failed since start (best-effort writes, ticket 11). No personal data.
      res.json({
        status: 'ok',
        time: new Date().toISOString(),
        auditWriteFailures: audit.failureCount(),
        ...(info.llm ? { modelProvider: { provider: info.llm.provider, modelId: info.llm.modelId } } : {}),
        ...(info.transcriptionProvider ? { transcriptionProvider: info.transcriptionProvider } : {}),
      });
    },
  };
}
