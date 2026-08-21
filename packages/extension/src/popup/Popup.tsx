import { useEffect, useState, type ReactNode } from 'react';
import { BuySmartClient, ApiError, deltaLabel, friendlyMessage, verdictBadge, type ComparisonDto } from '@buy-smart/client';
import { isSupportedUrl } from '@buy-smart/core';
import { loadSettings, saveSettings, type Settings } from '../settings.ts';

type State =
  | { kind: 'loading' }
  | { kind: 'unsupported'; host: string }
  | { kind: 'ready'; comparison: ComparisonDto }
  | { kind: 'error'; title: string; hint?: string };

export function Popup(): ReactNode {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    void (async () => {
      const loaded = await loadSettings();
      setSettings(loaded);

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = tab?.url ?? '';
      if (!url || !isSupportedUrl(url)) {
        let host = 'this page';
        try { host = new URL(url).hostname; } catch { /* keep the fallback */ }
        setState({ kind: 'unsupported', host });
        return;
      }

      const api = new BuySmartClient({ baseUrl: loaded.apiUrl, userId: loaded.userId });
      try {
        setState({ kind: 'ready', comparison: await api.compare(url) });
      } catch (error) {
        const friendly = error instanceof ApiError
          ? friendlyMessage(error)
          : { title: 'Something went wrong', hint: 'Please try again.' };
        setState({ kind: 'error', title: friendly.title, ...(friendly.hint ? { hint: friendly.hint } : {}) });
      }
    })();
  }, []);

  return (
    <>
      <div className="head">
        <div className="mark">Buy<span>Smart</span></div>
        <button
          className="gear"
          type="button"
          aria-label="Settings"
          onClick={() => setShowSettings((open) => !open)}
        >
          ⚙
        </button>
      </div>

      {showSettings && settings ? (
        <SettingsPanel
          settings={settings}
          onChange={async (patch) => setSettings(await saveSettings(patch))}
        />
      ) : (
        <Content state={state} />
      )}
    </>
  );
}

function SettingsPanel({
  settings, onChange,
}: { settings: Settings; onChange: (patch: Partial<Settings>) => Promise<void> }): ReactNode {
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);

  return (
    <div className="settings">
      <div className="check">
        <input
          id="auto-show"
          type="checkbox"
          checked={settings.autoShow}
          onChange={(event) => void onChange({ autoShow: event.target.checked })}
        />
        <label htmlFor="auto-show" style={{ display: 'inline', color: 'inherit' }}>
          Show the price panel automatically
        </label>
      </div>
      <label htmlFor="api-url">
        Comparison service
        <input
          id="api-url"
          type="text"
          value={apiUrl}
          onChange={(event) => setApiUrl(event.target.value)}
          onBlur={() => void onChange({ apiUrl: apiUrl.trim().replace(/\/$/, '') })}
          spellCheck={false}
        />
      </label>
      <p style={{ margin: 0, fontSize: 11, color: 'var(--faint)' }}>
        Point this at your own deployment if you self-host. Nothing but the product link you are
        viewing is ever sent.
      </p>
    </div>
  );
}

function Content({ state }: { state: State }): ReactNode {
  if (state.kind === 'loading') {
    return <div className="msg">Checking other shops…</div>;
  }

  if (state.kind === 'unsupported') {
    return (
      <div className="msg">
        <strong>Nothing to compare here</strong>
        We don't cover {state.host} yet. Open a product page on Amazon, Flipkart, Myntra, AJIO,
        Croma, Nykaa, Tata CLiQ, JioMart, Reliance Digital or Vijay Sales.
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div className="msg">
        <strong>{state.title}</strong>
        {state.hint}
      </div>
    );
  }

  const { comparison } = state;
  const saving = comparison.best && comparison.savings.minor > 0;

  return (
    <>
      <div className="body">
        {saving ? (
          <>
            <div className="big">Save {comparison.savings.display}</div>
            <div className="sub">
              {comparison.best!.offer.marketplaceName} has it for{' '}
              {comparison.best!.landedPrice.display} delivered — {comparison.savingsPercent}% less.
            </div>
          </>
        ) : (
          <>
            <div className="big flat">
              {comparison.matches.length > 0 ? 'Already the best price' : 'No match found elsewhere'}
            </div>
            <div className="sub">
              {comparison.matches.length > 0
                ? 'No other shop beats this once delivery is counted.'
                : 'We could not find this exact product on another shop we cover.'}
            </div>
          </>
        )}
      </div>

      {comparison.matches.length > 0 ? (
        <div className="rows">
          {comparison.matches.map((match) => (
            <div className="row" key={`${match.offer.marketplace}:${match.offer.productId}`}>
              <div className="row-main">
                <div className="shop">
                  {match.offer.marketplaceName}
                  {match.verdict === 'variant' ? <span className="tag v">variant</span> : null}
                  {match.offer.inStock ? null : <span className="tag o">out of stock</span>}
                </div>
                <div className="tt" title={match.offer.title}>{match.offer.title}</div>
              </div>
              <div>
                <div className="price">{match.landedPrice.display}</div>
                {match.cheaper ? <div className="delta">{deltaLabel(match)}</div> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {saving ? (
        <a
          className="cta"
          href={comparison.best!.buyUrl}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
        >
          Buy at {comparison.best!.offer.marketplaceName} · {verdictBadge(comparison.best!.verdict).label}
        </a>
      ) : null}

      <div className="foot">{comparison.disclosure}</div>
    </>
  );
}
