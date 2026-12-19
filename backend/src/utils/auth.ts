import jwt = require('aws-jwt-verify');
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AwsConfig } from './config';
import { AppError } from './errors';

/** Builds middleware that requires a valid Cognito access token for the Central Coordinator pool. */
export function requireCoordinator(cognito: AwsConfig['cognito']): RequestHandler {
  const verifier = jwt.CognitoJwtVerifier.create({
    userPoolId: cognito.userPoolId,
    clientId: cognito.clientId,
    tokenUse: 'access',
  });
  return async (req: Request, res: Response, next: NextFunction) => {
    const match = /^Bearer (\S+)$/.exec(req.header('authorization') ?? '');
    if (!match) return next(new AppError(401, 'unauthorized', 'Sign-in required'));
    try {
      const payload = await verifier.verify(match[1]);
      res.locals.coordinator = String(payload.username ?? payload.sub);
      next();
    } catch {
      next(new AppError(401, 'unauthorized', 'Invalid or expired token'));
    }
  };
}
