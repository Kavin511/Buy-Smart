import type { ComparisonDto } from '@buy-smart/client';

/**
 * The content script <-> service worker protocol.
 *
 * The content script deliberately knows nothing about marketplaces, URL shapes
 * or the API. It reports where it is and renders what it is told, so the code
 * injected into a shopping page stays tiny and carries no credentials, and a
 * new marketplace ships without touching anything that runs in page context.
 */

export type ContentMessage =
  /** "I am on this page; is it worth comparing?" */
  | { readonly kind: 'page_loaded'; readonly url: string }
  /** User expanded the widget and wants the full comparison. */
  | { readonly kind: 'request_comparison'; readonly url: string }
  | { readonly kind: 'dismissed'; readonly url: string };

export type WorkerMessage =
  | { readonly kind: 'not_supported' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'comparison'; readonly comparison: ComparisonDto }
  | { readonly kind: 'failed'; readonly message: string };

export const DISMISS_TTL_MS = 6 * 60 * 60 * 1000;
