import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.ts';
import type { Logger } from '../log.ts';
import { RateLimiter } from '../rate-limit.ts';
import { Router, type RequestContext } from './router.ts';

/** Far more than any of our request bodies need; beyond it we hang up. */
const MAX_BODY_BYTES = 64 * 1024;

export interface ServerDeps {
  readonly config: Config;
  readonly logger: Logger;
  readonly router: Router;
}

/**
 * Read and parse a JSON body with a hard size ceiling.
 *
 * The ceiling is enforced while streaming, not after: buffering an unbounded
 * body and then rejecting it is the bug, not the rejection.
 */
async function readJsonBody(
  req: IncomingMessage,
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, message: 'Request body too large.' };
    }
    chunks.push(buffer);
  }

  if (total === 0) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { ok: false, status: 400, message: 'Request body is not valid JSON.' };
  }
}

/**
 * Decide the `Access-Control-Allow-Origin` value.
 *
 * Browser extensions are the awkward case: a Chrome content script sends
 * `Origin: chrome-extension://<id>` and a Firefox one `moz-extension://<id>`,
 * neither of which can be enumerated in config before a store listing exists.
 * They are allowed by scheme; everything else must be listed explicitly.
 * Nothing here is credentialed, so this grants read access to a public API
 * rather than anything acting on a user's behalf.
 */
export function resolveCorsOrigin(origin: string | undefined, allowed: readonly string[]): string | null {
  if (!origin) return null;
  if (allowed.includes(origin) || allowed.includes('*')) return origin;
  if (/^(chrome|moz|safari-web)-extension:\/\/[a-z0-9-]+$/i.test(origin)) return origin;
  return null;
}

export function createHttpServer(deps: ServerDeps): Server {
  const { config, logger, router } = deps;
  const limiter = new RateLimiter(config.rateLimit);

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void handle(req, res);
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = randomUUID().slice(0, 8);
    const started = Date.now();
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const log = logger.child({ requestId });

    const origin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
    const allowedOrigin = resolveCorsOrigin(origin, config.corsOrigins);

    const baseHeaders: Record<string, string> = {
      'x-request-id': requestId,
      vary: 'Origin',
      ...(allowedOrigin
        ? {
            'access-control-allow-origin': allowedOrigin,
            'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
            'access-control-allow-headers': 'content-type,x-user-id',
            'access-control-max-age': '600',
          }
        : {}),
    };

    const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      const merged = { ...baseHeaders, ...headers };
      if (body === undefined || status === 204) {
        res.writeHead(status, merged);
        res.end();
      } else {
        res.writeHead(status, { ...merged, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body));
      }
      log.info('request', { method: req.method, path: url.pathname, status, durationMs: Date.now() - started });
    };

    try {
      if (req.method === 'OPTIONS') {
        send(204, undefined);
        return;
      }

      const forwarded = req.headers['x-forwarded-for'];
      const ip =
        (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ??
        req.socket.remoteAddress ??
        'unknown';

      // Health checks must answer even when the limiter is saturated, or a
      // traffic spike takes the instance out of its own load balancer.
      if (url.pathname !== '/health') {
        const verdict = limiter.check(ip);
        if (!verdict.allowed) {
          send(
            429,
            { error: { code: 'rate_limited', message: 'Too many requests. Please slow down.' } },
            { 'retry-after': String(Math.ceil(verdict.retryAfterMs / 1000)) },
          );
          return;
        }
      }

      const matched = router.match(req.method ?? 'GET', url.pathname);
      if (!matched) {
        send(404, { error: { code: 'not_found', message: `No route for ${req.method} ${url.pathname}` } });
        return;
      }

      let body: unknown;
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
        const parsed = await readJsonBody(req);
        if (!parsed.ok) {
          send(parsed.status, { error: { code: 'bad_request', message: parsed.message } });
          return;
        }
        body = parsed.value;
      }

      const ctx: RequestContext = {
        method: req.method ?? 'GET',
        path: url.pathname,
        params: matched.params,
        query: url.searchParams,
        body,
        headers: req.headers as Record<string, string | string[] | undefined>,
        ip,
        requestId,
      };

      const response = await matched.route.handler(ctx);
      if (response.location !== undefined) {
        send(response.status, undefined, { ...(response.headers ?? {}), location: response.location });
        return;
      }
      send(response.status, response.body, (response.headers as Record<string, string>) ?? {});
    } catch (error) {
      log.error('unhandled_error', { error: String(error), stack: (error as Error)?.stack });
      // Never leak an internal message or a stack trace to the client.
      send(500, { error: { code: 'internal_error', message: 'Something went wrong on our side.', requestId } });
    }
  }
}
