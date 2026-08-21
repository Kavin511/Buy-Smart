import { allMarketplaces, refKey as toRefKey } from '@buy-smart/core';
import type { Config } from './config.ts';
import type { Logger } from './log.ts';
import { alertDto, comparisonDto, moneyDto, offerDto } from './dto.ts';
import { Router, type HttpResponse, type RequestContext } from './http/router.ts';
import type { ComparisonService, ServiceFailure } from './service.ts';

const STATUS_FOR: Record<ServiceFailure['code'], number> = {
  invalid_url: 400,
  unsupported_marketplace: 422,
  not_a_product_page: 422,
  product_not_found: 404,
};

function fail(error: ServiceFailure): HttpResponse {
  return { status: STATUS_FOR[error.code], body: { error } };
}

function badRequest(message: string): HttpResponse {
  return { status: 400, body: { error: { code: 'bad_request', message } } };
}

/** Pull a required string field out of a JSON body. */
function stringField(body: unknown, field: string): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * Client-supplied identity for watchlists.
 *
 * A random id the client generates and keeps is enough to own a watchlist, and
 * it means price alerts work with no signup and no personal data at rest. It is
 * validated to a conservative shape so it cannot be used to smuggle anything
 * into a storage key.
 */
function userId(ctx: RequestContext): string | null {
  const raw = ctx.headers['x-user-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) return null;
  return value;
}

export interface RouteDeps {
  readonly service: ComparisonService;
  readonly config: Config;
  readonly logger: Logger;
  readonly redirectBase: string;
}

export function buildRouter(deps: RouteDeps): Router {
  const { service, config, redirectBase } = deps;
  const router = new Router();
  const names = service.marketplaceNames();

  router.get('/health', () => ({
    status: 200,
    body: {
      status: 'ok',
      providerMode: service.providerMode,
      pushEnabled: service.pushEnabled,
      pageReads: config.allowPageReads,
      marketplaces: allMarketplaces().length,
      uptimeSeconds: Math.round(process.uptime()),
    },
  }));

  router.get('/v1/marketplaces', () => ({
    status: 200,
    body: {
      marketplaces: allMarketplaces().map((m) => ({
        id: m.id,
        name: m.name,
        hosts: m.hosts,
        currency: m.currency,
        categories: m.categories,
      })),
    },
  }));

  /** Fast path for the extension badge: just the product the user is looking at. */
  router.post('/v1/resolve', async (ctx) => {
    const url = stringField(ctx.body, 'url');
    if (!url) return badRequest('Provide a product URL as `url`.');
    const result = await service.resolve(url);
    if (!result.ok) return fail(result.error);
    const key = toRefKey(result.value.ref);
    return {
      status: 200,
      body: {
        offer: offerDto(result.value, names[result.value.ref.marketplace] ?? result.value.ref.marketplace),
        refKey: key,
      },
    };
  });

  /** The main operation: find this product cheaper somewhere else. */
  router.post('/v1/compare', async (ctx) => {
    const url = stringField(ctx.body, 'url');
    if (!url) return badRequest('Provide a product URL as `url`.');

    const result = await service.compare(url);
    if (!result.ok) return fail(result.error);

    const { comparison, stats, cached } = result.value;
    return {
      status: 200,
      body: comparisonDto({
        comparison,
        marketplaceNames: names,
        redirectBase,
        stats,
        dataSource: service.providerMode,
        cached,
      }),
      // Short shared cache window: prices move, but a burst of requests for the
      // same trending product should not each cost a full fan-out.
      headers: { 'cache-control': 'public, max-age=60' },
    };
  });

  router.get('/v1/search', async (ctx) => {
    const q = ctx.query.get('q')?.trim() ?? '';
    if (q === '') return badRequest('Provide a search term as `q`.');
    if (q.length > 200) return badRequest('Search term is too long.');
    const offers = await service.search(q);
    return {
      status: 200,
      body: {
        query: q,
        offers: offers.map((offer) => offerDto(offer, names[offer.ref.marketplace] ?? offer.ref.marketplace)),
      },
    };
  });

  router.get('/v1/products/:refKey/history', (ctx) => {
    const key = ctx.params['refKey'];
    if (!key) return badRequest('Missing product key.');
    const days = Math.min(Math.max(Number(ctx.query.get('days') ?? 90), 1), 365);
    const points = service.history(key, days);
    const stats = service.stats(key, days);
    return {
      status: 200,
      body: {
        refKey: key,
        windowDays: days,
        points: points.map((p) => ({ at: p.at, price: moneyDto(p.price), inStock: p.inStock })),
        ...(stats ? { stats: { isAllTimeLow: stats.isAllTimeLow, min: moneyDto(stats.min), max: moneyDto(stats.max), average: moneyDto(stats.average) } } : {}),
      },
    };
  });

  router.post('/v1/alerts', async (ctx) => {
    const id = userId(ctx);
    if (!id) return badRequest('Provide an `x-user-id` header (8-64 chars, A-Z a-z 0-9 _ -).');

    const url = stringField(ctx.body, 'url');
    if (!url) return badRequest('Provide a product URL as `url`.');

    const rawTarget = (ctx.body as Record<string, unknown> | undefined)?.['targetPrice'];
    const target = Number(rawTarget);
    if (!Number.isFinite(target) || target <= 0) {
      return badRequest('Provide a positive `targetPrice` in rupees.');
    }

    const resolved = await service.resolve(url);
    if (!resolved.ok) return fail(resolved.error);

    const alert = service.createAlert({
      userId: id,
      ref: resolved.value.ref,
      productTitle: resolved.value.title,
      targetPriceMajor: target,
    });
    return { status: 201, body: { alert: alertDto(alert) } };
  });

  router.get('/v1/alerts', (ctx) => {
    const id = userId(ctx);
    if (!id) return badRequest('Provide an `x-user-id` header.');
    return { status: 200, body: { alerts: service.listAlerts(id).map(alertDto) } };
  });

  router.delete('/v1/alerts/:id', (ctx) => {
    const user = userId(ctx);
    if (!user) return badRequest('Provide an `x-user-id` header.');
    const alertId = ctx.params['id'] ?? '';
    return service.deleteAlert(alertId, user)
      ? { status: 204 }
      : { status: 404, body: { error: { code: 'not_found', message: 'No such alert.' } } };
  });

  /**
   * Register a device for price-drop notifications.
   *
   * The response reports whether delivery is actually configured, so a client
   * can avoid promising a notification the server cannot send.
   */
  router.post('/v1/devices', (ctx) => {
    const user = userId(ctx);
    if (!user) return badRequest('Provide an `x-user-id` header.');

    const token = stringField(ctx.body, 'token');
    if (!token) return badRequest('Provide a push `token`.');
    if (token.length > 512) return badRequest('Push token is implausibly long.');

    const platform = stringField(ctx.body, 'platform');
    if (platform !== 'ios' && platform !== 'android' && platform !== 'web') {
      return badRequest('`platform` must be ios, android or web.');
    }

    const { deliveryEnabled } = service.registerDevice(user, token, platform);
    return { status: 201, body: { registered: true, deliveryEnabled } };
  });

  /**
   * Delete everything held for this install.
   *
   * Both app stores require a deletion path that does not depend on having an
   * account to sign into, which is why this is keyed on the same client id that
   * owns the watchlist.
   */
  router.delete('/v1/me', (ctx) => {
    const user = userId(ctx);
    if (!user) return badRequest('Provide an `x-user-id` header.');
    const removed = service.deleteUserData(user);
    return { status: 200, body: { deleted: removed } };
  });

  /**
   * Outbound click tracking.
   *
   * Comparison responses hand out `/r/<clickId>` rather than the affiliate URL
   * itself. That keeps attribution in one place, lets a network's link format
   * change without invalidating links already sent to clients, and keeps
   * credentials out of the API's public responses.
   */
  router.get('/r/:clickId', (ctx) => {
    const clickId = ctx.params['clickId'] ?? '';
    const click = service.resolveClick(clickId);
    if (!click) {
      return { status: 404, body: { error: { code: 'unknown_link', message: 'This link has expired. Please search again.' } } };
    }
    deps.logger.info('affiliate_click', {
      clickId, network: click.network, product: click.refKey, source: click.sourceRefKey,
    });
    return {
      status: 302,
      location: click.targetUrl,
      // Never cache a redirect whose target we may rotate.
      headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer-when-downgrade' },
    };
  });

  return router;
}
