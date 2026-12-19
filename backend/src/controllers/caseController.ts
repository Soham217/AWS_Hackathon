import type { Request, Response } from 'express';
import type { AuditService } from '../services/auditService';
import type { Case, CaseService } from '../services/caseService';
import type { PortfolioExtractor } from '../services/portfolioService';
import { logger } from '../utils/logger';
import { newUploadToken } from '../utils/uploadToken';
import { caseIdSchema, closeCaseSchema, createCaseSchema, extractSchema, parseOrThrow } from '../utils/validation';

/** Case fields that only the backend may see. */
function withoutSecrets({ uploadTokenHash: _hash, ...rest }: Case): Omit<Case, 'uploadTokenHash'> {
  return rest;
}

const who = (res: Response) => String(res.locals.coordinator);

export function createCaseController(cases: CaseService, portfolios: PortfolioExtractor, audit: AuditService) {
  return {
    /** Parent, anonymous. Returns the structured Portfolio for the Parent to review. Stores nothing. */
    async extract(req: Request, res: Response) {
      const input = parseOrThrow(extractSchema, req.body, 'description');
      res.json({ portfolio: await portfolios.extract(input.description, input.languageHint) });
    },

    /**
     * Parent, anonymous. Stores a Case from the reviewed Portfolio. Without a Portfolio it extracts from
     * `description` first (ticket 02 behaviour), so an invalid model answer never creates a half-empty Case.
     */
    async create(req: Request, res: Response) {
      const input = parseOrThrow(createCaseSchema, req.body, 'case');
      const portfolio = input.portfolio ?? (await portfolios.extract(input.description!, input.languageHint));
      const upload = newUploadToken();
      const created = await cases.create({
        portfolio,
        zone: input.zone,
        lastSeen: input.lastSeen,
        parentEmail: input.parentEmail,
        uploadTokenHash: upload.hash,
      });
      logger.info('case created', { caseId: created.caseId, language: created.language });
      await audit.record({ caseId: created.caseId, actor: 'parent', action: 'case_created', details: { language: created.language, zone: created.zone ?? null } });
      // The Parent gets back only what they need; the contact email is not echoed.
      // uploadToken is shown once. It authorises this Parent's later calls for this Case (photo upload).
      res.status(201).json({
        caseId: created.caseId,
        status: created.status,
        createdAt: created.createdAt,
        portfolio: created.portfolio,
        uploadToken: upload.token,
      });
    },
    /** Central Coordinator. */
    async list(_req: Request, res: Response) {
      const open = await cases.listOpen();
      // The console polls this list, so a repeat view of the same Case within a minute is one audit entry.
      await Promise.all(open.map((c) => audit.record({ caseId: c.caseId, actor: who(res), action: 'case_viewed', details: { via: 'list' } }, { dedupeSeconds: 60 })));
      res.json({ cases: open.map(withoutSecrets) });
    },

    /** Central Coordinator. */
    async get(req: Request, res: Response) {
      const id = parseOrThrow(caseIdSchema, req.params.id, 'case id');
      const found = await cases.get(id);
      await audit.record({ caseId: id, actor: who(res), action: 'case_viewed', details: { via: 'detail' } });
      res.json(withoutSecrets(found));
    },

    /** Central Coordinator. Manual close means the child was found elsewhere. */
    async close(req: Request, res: Response) {
      const id = parseOrThrow(caseIdSchema, req.params.id, 'case id');
      parseOrThrow(closeCaseSchema, req.body ?? {}, 'close request');
      const closed = await cases.close(id, 'closed_found_elsewhere');
      logger.info('case closed', { caseId: id, by: res.locals.coordinator, status: closed.status });
      await audit.record({ caseId: id, actor: who(res), action: 'case_closed', details: { status: closed.status } });
      res.json(withoutSecrets(closed));
    },
  };
}

