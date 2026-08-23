import type { Server } from 'node:http';
import { assertServableInProduction, loadConfig, type Config } from './config.ts';
import { createLogger, type Logger } from './log.ts';
import { createHttpServer } from './http/server.ts';
import { buildRouter } from './routes.ts';
import { ComparisonService } from './service.ts';
import { MemoryStore } from './store/memory.ts';
import { SqliteStore } from './store/sqlite.ts';
import type { Store } from './store/types.ts';

export interface App {
  readonly server: Server;
  readonly service: ComparisonService;
  readonly store: Store;
  readonly config: Config;
  readonly logger: Logger;
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

export interface CreateAppOptions {
  readonly config?: Config;
  readonly store?: Store;
  readonly logger?: Logger;
  readonly now?: () => number;
  readonly publicBaseUrl?: string;
}

export function createApp(options: CreateAppOptions = {}): App {
  const config = options.config ?? loadConfig();
  const logger = options.logger ?? createLogger(config.logLevel);

  const store =
    options.store ??
    (config.database
      ? new SqliteStore(config.database)
      : new MemoryStore());

  if (!options.store && !config.database) {
    logger.warn('using_memory_store', {
      detail: 'Price history will not survive a restart. Set DATABASE_PATH to persist it.',
    });
  }

  const service = new ComparisonService({
    config,
    store,
    logger,
    ...(options.now ? { now: options.now } : {}),
  });

  // Fail fast, before a listener exists, so a misconfigured deploy never takes
  // traffic rather than serving fabricated prices for however long nobody looks.
  assertServableInProduction(config, service.providerMode);

  const base = options.publicBaseUrl ?? process.env['PUBLIC_BASE_URL'] ?? `http://localhost:${config.port}`;
  const router = buildRouter({ service, config, logger, redirectBase: `${base.replace(/\/$/, '')}/r` });
  const server = createHttpServer({ config, logger, router });

  let scheduler: ReturnType<typeof setInterval> | undefined;

  return {
    server,
    service,
    store,
    config,
    logger,

    async listen(port = config.port): Promise<number> {
      await new Promise<void>((resolve) => server.listen(port, config.host, resolve));
      const address = server.address();
      const actual = typeof address === 'object' && address ? address.port : port;
      logger.info('listening', { port: actual, host: config.host, providerMode: service.providerMode });

      // Price-alert sweep. Hourly is frequent enough to catch a real drop and
      // infrequent enough to stay well inside every marketplace's tolerance.
      // The retention prune rides along: it is cheap, and giving it its own
      // timer would be one more thing to forget when this moves to a worker.
      let sweeps = 0;
      scheduler = setInterval(() => {
        void service.runAlertSweep().catch((error: unknown) => {
          logger.error('alert_sweep_failed', { error: String(error) });
        });

        // Once a day, not hourly — pruning is not urgent and the delete is wide.
        sweeps += 1;
        if (sweeps % 24 === 0) {
          try {
            const pruned = store.pruneOldData(Date.now());
            if (pruned.clicks > 0 || pruned.pricePoints > 0) logger.info('pruned', pruned);
          } catch (error) {
            logger.error('prune_failed', { error: String(error) });
          }
        }
      }, 60 * 60 * 1000);
      scheduler.unref();

      return actual;
    },

    async close(): Promise<void> {
      if (scheduler) clearInterval(scheduler);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
      logger.info('closed');
    },
  };
}
