import { BuySmartClient, generateUserId } from '@buy-smart/client';

const USER_ID_KEY = 'buysmart.userId';

/**
 * Load, or create once and remember, the id that owns this browser's watchlist.
 *
 * Falls back to a per-session id when storage is unavailable (private mode,
 * blocked cookies) so comparisons keep working even though alerts will not
 * persist. Losing the watchlist is a smaller failure than a blank page.
 */
function loadUserId(): string {
  try {
    const existing = localStorage.getItem(USER_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
    const fresh = generateUserId();
    localStorage.setItem(USER_ID_KEY, fresh);
    return fresh;
  } catch {
    return generateUserId();
  }
}

/** Same-origin in dev via the Vite proxy; VITE_API_URL overrides for deploys. */
const baseUrl = import.meta.env['VITE_API_URL'] ?? '';

export const api = new BuySmartClient({ baseUrl, userId: loadUserId() });
