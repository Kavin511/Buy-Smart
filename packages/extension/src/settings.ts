/** User-facing settings, persisted in `chrome.storage.sync`. */
export interface Settings {
  /** Show the floating widget automatically on product pages. */
  readonly autoShow: boolean;
  /** Base URL of the comparison API. Configurable for self-hosting. */
  readonly apiUrl: string;
  /** Stable per-install id owning this install's watchlist. */
  readonly userId: string;
}

const DEFAULTS: Omit<Settings, 'userId'> = {
  autoShow: true,
  apiUrl: 'http://localhost:8787',
};

const KEY = 'buysmart.settings';

function randomId(): string {
  return (globalThis.crypto?.randomUUID?.() ?? String(Date.now())).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
}

export async function loadSettings(): Promise<Settings> {
  try {
    const stored = (await chrome.storage.sync.get(KEY))[KEY] as Partial<Settings> | undefined;
    const userId = stored?.userId && /^[A-Za-z0-9_-]{8,64}$/.test(stored.userId) ? stored.userId : randomId();
    const settings: Settings = { ...DEFAULTS, ...stored, userId };
    // Persist the generated id so the watchlist survives a browser restart.
    if (stored?.userId !== userId) await chrome.storage.sync.set({ [KEY]: settings });
    return settings;
  } catch {
    // Storage can be unavailable in a locked-down profile; comparisons should
    // still work even if preferences cannot be remembered.
    return { ...DEFAULTS, userId: randomId() };
  }
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = { ...current, ...patch };
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}
