import fs = require('fs');
import path = require('path');
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import dynamo = require('@aws-sdk/client-dynamodb');
import { createApp } from '../src/app';
import type { AppOptions } from '../src/app';
import { loadConfig } from '../src/utils/config';

export const config = loadConfig();

export const docs = ddb.DynamoDBDocumentClient.from(new dynamo.DynamoDBClient({ region: config.aws.region }));

export interface RunningApp {
  baseUrl: string;
  close(): Promise<void>;
}

/** Starts the real API in-process on a random free port. AWS calls go to the real services. */
export async function startApp(options: AppOptions = {}): Promise<RunningApp> {
  const app = createApp({ config, parentRateLimitPerMinute: 100, ...options });
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

/** Signs in the Central Coordinator against the real Cognito pool, using the gitignored local password file. */
export async function coordinatorToken(): Promise<string> {
  const file = path.resolve(__dirname, '..', '..', '.secrets', 'coordinator-password.txt');
  const creds = Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  const res = await fetch(`https://cognito-idp.${config.aws.cognito.region}.amazonaws.com/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: config.aws.cognito.clientId,
      AuthParameters: { USERNAME: creds.username, PASSWORD: creds.password },
    }),
  });
  const body = (await res.json()) as { AuthenticationResult?: { AccessToken: string }; message?: string };
  if (!body.AuthenticationResult) throw new Error(`Cognito sign-in failed: ${res.status} ${body.message ?? ''}`);
  return body.AuthenticationResult.AccessToken;
}

export async function deleteCase(caseId: string): Promise<void> {
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.cases, Key: { caseId } }));
}

export async function getStoredCase(caseId: string): Promise<Record<string, unknown> | undefined> {
  const res = await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }));
  return res.Item;
}
