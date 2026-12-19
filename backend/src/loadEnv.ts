/**
 * Loads backend/.env into process.env before any AWS SDK clients are created.
 * This file must be the first import in server.ts so env vars are set before
 * createApp() / createAwsClients() run.
 * Production (Fargate) uses an IAM task role instead — the .env file won't
 * exist there, so this is a no-op in production.
 */
import fs = require('fs');
import path = require('path');

const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) process.env[m[1]] = m[2].trim();
  }
}
