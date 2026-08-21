import type { ApiErrorCode } from './types.ts';

/**
 * A failure a UI can render directly.
 *
 * Every path — HTTP error, network drop, timeout, unparseable response —
 * produces one of these, so no caller ever has to handle a bare `unknown`.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly hostname?: string;
  readonly requestId?: string;
  /** True when trying again might work: network blips, rate limits, 5xx. */
  readonly retryable: boolean;

  constructor(init: {
    code: ApiErrorCode;
    message: string;
    status?: number;
    hostname?: string;
    requestId?: string;
    retryable?: boolean;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status ?? 0;
    if (init.hostname !== undefined) this.hostname = init.hostname;
    if (init.requestId !== undefined) this.requestId = init.requestId;
    this.retryable = init.retryable ?? ['rate_limited', 'internal_error', 'network_error', 'timeout'].includes(init.code);
  }
}

/**
 * Turn an error code into something worth showing a shopper.
 *
 * Deliberately actionable rather than descriptive: "we don't support this
 * shop yet" tells the user what happened, but the suggestion tells them what
 * to do about it.
 */
export function friendlyMessage(error: ApiError): { title: string; hint?: string } {
  switch (error.code) {
    case 'invalid_url':
      return { title: "That doesn't look like a link", hint: 'Paste the full product link, starting with https://' };
    case 'unsupported_marketplace':
      return {
        title: error.hostname ? `We don't support ${error.hostname} yet` : "We don't support that shop yet",
        hint: 'Try a link from Amazon, Flipkart, Myntra, AJIO, Croma, Nykaa, Tata CLiQ, JioMart or Reliance Digital.',
      };
    case 'not_a_product_page':
      return { title: 'That link is not a product page', hint: 'Open the product itself and copy the link from there.' };
    case 'product_not_found':
      return { title: "We couldn't read that product", hint: 'It may be sold out or the link may have expired.' };
    case 'rate_limited':
      return { title: 'Too many searches just now', hint: 'Give it a few seconds and try again.' };
    case 'timeout':
      return { title: 'That took too long', hint: 'The shops were slow to respond. Try again.' };
    case 'network_error':
      return { title: "Can't reach Buy Smart", hint: 'Check your connection and try again.' };
    default:
      return { title: 'Something went wrong', hint: 'Please try again in a moment.' };
  }
}
