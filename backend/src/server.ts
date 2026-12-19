// Must be the very first import so AWS credentials are in process.env
// before createAwsClients() is called inside createApp().
import './loadEnv';

import { createApp } from './app';
import type { FleetSimulator } from './services/fleetSimulator';
import type { TimeoutService } from './services/timeoutService';
import { logger } from './utils/logger';

const port = Number(process.env.PORT ?? 3001);

try {
  const app = createApp();
  const fleet = app.locals.fleet as FleetSimulator;
  const server = app.listen(port, () => logger.info('SafeHaven API listening', { port }));
  void fleet.start();
  const timeouts = app.locals.timeouts as TimeoutService;
  timeouts.start();
  const shutdown = () => {
    timeouts.stop();
    void fleet.stop().finally(() => server.close(() => process.exit(0)));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
} catch (err) {
  logger.error('startup failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}
