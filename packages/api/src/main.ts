import { createApp } from './app.ts';

const app = createApp();
await app.listen();

/** Drain in-flight requests before exiting so a deploy does not drop responses. */
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.logger.info('shutting_down', { signal });
    void app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
