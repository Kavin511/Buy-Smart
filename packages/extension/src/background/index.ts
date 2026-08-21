import { BuySmartClient, type ComparisonDto } from '@buy-smart/client';
import { isSupportedUrl, parseProductUrl } from '@buy-smart/core';
import { DISMISS_TTL_MS, type ContentMessage, type WorkerMessage } from '../messages.ts';
import { loadSettings } from '../settings.ts';

/**
 * Service worker.
 *
 * All the intelligence lives here rather than in the content script: URL
 * parsing, the API call, caching, and the toolbar badge. MV3 can terminate this
 * worker at any moment, so nothing is kept only in memory that the extension
 * cannot rebuild — `chrome.storage.session` holds anything that must survive a
 * restart mid-browse.
 */

interface CacheEntry {
  readonly comparison: ComparisonDto;
  readonly at: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const memoryCache = new Map<string, CacheEntry>();

async function client(): Promise<BuySmartClient> {
  const settings = await loadSettings();
  return new BuySmartClient({ baseUrl: settings.apiUrl, userId: settings.userId, timeoutMs: 20_000 });
}

/** Canonical product key, so the same product reached by two URLs is one entry. */
function cacheKey(url: string): string | null {
  const parsed = parseProductUrl(url);
  if (!parsed.ok) return null;
  return parsed.value.ref.variantId
    ? `${parsed.value.ref.marketplace}:${parsed.value.ref.productId}:${parsed.value.ref.variantId}`
    : `${parsed.value.ref.marketplace}:${parsed.value.ref.productId}`;
}

async function dismissedRecently(key: string): Promise<boolean> {
  try {
    const store = (await chrome.storage.session.get('dismissed'))['dismissed'] as Record<string, number> | undefined;
    const at = store?.[key];
    return at !== undefined && Date.now() - at < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

async function markDismissed(key: string): Promise<void> {
  try {
    const store = ((await chrome.storage.session.get('dismissed'))['dismissed'] ?? {}) as Record<string, number>;
    store[key] = Date.now();
    await chrome.storage.session.set({ dismissed: store });
  } catch {
    // Non-fatal: the widget will simply reappear on the next page load.
  }
}

async function getComparison(url: string): Promise<ComparisonDto> {
  const key = cacheKey(url) ?? url;
  const cached = memoryCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.comparison;

  const api = await client();
  const comparison = await api.compare(url);
  memoryCache.set(key, { comparison, at: Date.now() });
  return comparison;
}

/**
 * Toolbar badge.
 *
 * Shows the saving in whole rupees, abbreviated, because a badge fits about
 * four characters. Green only when there is something real to act on.
 */
function setBadge(tabId: number, comparison: ComparisonDto | null): void {
  if (!comparison || !comparison.best || comparison.savings.minor === 0) {
    void chrome.action.setBadgeText({ tabId, text: '' });
    return;
  }
  const rupees = Math.round(comparison.savings.minor / 100);
  const text = rupees >= 100_000
    ? `${Math.round(rupees / 100_000)}L`
    : rupees >= 1000
      ? `${Math.round(rupees / 1000)}k`
      : String(rupees);
  void chrome.action.setBadgeText({ tabId, text: `₹${text}` });
  void chrome.action.setBadgeBackgroundColor({ tabId, color: '#0f7a4a' });
  void chrome.action.setTitle({
    tabId,
    title: `Save ${comparison.savings.display} at ${comparison.best.offer.marketplaceName}`,
  });
}

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  const message = raw as ContentMessage;
  const tabId = sender.tab?.id;

  void (async (): Promise<void> => {
    const reply = (response: WorkerMessage): void => sendResponse(response);

    if (message.kind === 'dismissed') {
      const key = cacheKey(message.url);
      if (key) await markDismissed(key);
      reply({ kind: 'not_supported' });
      return;
    }

    if (!isSupportedUrl(message.url)) {
      reply({ kind: 'not_supported' });
      return;
    }

    const key = cacheKey(message.url);
    if (!key) {
      // A marketplace page that is not a product page — a category or search.
      reply({ kind: 'not_supported' });
      return;
    }

    const settings = await loadSettings();
    if (message.kind === 'page_loaded' && (!settings.autoShow || (await dismissedRecently(key)))) {
      reply({ kind: 'not_supported' });
      return;
    }

    try {
      const comparison = await getComparison(message.url);
      if (tabId !== undefined) setBadge(tabId, comparison);
      reply({ kind: 'comparison', comparison });
    } catch (error) {
      reply({ kind: 'failed', message: error instanceof Error ? error.message : 'Comparison failed.' });
    }
  })();

  // Keep the message channel open for the async reply above.
  return true;
});

/** Clear a stale badge as soon as the tab navigates away from the product. */
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url !== undefined) {
    const key = cacheKey(change.url);
    if (!key) void chrome.action.setBadgeText({ tabId, text: '' });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.action.setBadgeText({ text: '' });
});

export {};
