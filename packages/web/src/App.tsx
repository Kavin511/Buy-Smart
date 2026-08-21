import { useEffect, useState, type ReactNode } from 'react';
import { friendlyMessage } from '@buy-smart/client';
import { api } from './api.ts';
import { useCompare } from './hooks/useCompare.ts';
import { useAlerts } from './hooks/useAlerts.ts';
import { ComparisonView } from './components/ComparisonView.tsx';
import { Watchlist } from './components/Watchlist.tsx';
import { LoadingOffers, Notice } from './components/Bits.tsx';

const EXAMPLES: Array<[string, string]> = [
  ['iPhone 15', 'https://www.amazon.in/dp/B0CHX1W1XY'],
  ['Sony WH-1000XM5', 'https://www.amazon.in/dp/B0BXQ1FQ8H'],
  ['Dell Inspiron 15', 'https://www.amazon.in/dp/B0CJ8YQ2DQ'],
  ['Dove Shampoo', 'https://www.nykaa.com/p/445123'],
];

export function App(): ReactNode {
  const [url, setUrl] = useState('');
  const { state, compare } = useCompare();
  const { alerts, error: alertError, add, remove, removeAll } = useAlerts();
  const [mode, setMode] = useState<string | null>(null);

  useEffect(() => {
    // Surfaced so it is obvious when the app is serving fixture data rather
    // than live marketplace prices.
    void api.health().then((h) => setMode(h.providerMode)).catch(() => setMode(null));
  }, []);

  const run = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed === '') return;
    setUrl(trimmed);
    void compare(trimmed);
  };

  return (
    <div className="shell">
      <header className="masthead">
        <h1 className="wordmark">Buy<span>Smart</span></h1>
        <p className="tagline">the same product, cheaper</p>
        {mode ? <span className="mode-pill">{mode === 'fixture' ? 'demo data' : 'live prices'}</span> : null}
      </header>

      <section className="hero">
        <h2>Paste a product link. We'll find it cheaper.</h2>
        <p>
          Works with Amazon, Flipkart, Myntra, AJIO, Croma, Nykaa, Tata CLiQ, JioMart, Reliance Digital
          and Vijay Sales. We rank by what you actually pay — delivery included.
        </p>

        <form
          className="url-form"
          onSubmit={(event) => { event.preventDefault(); run(url); }}
        >
          <label className="sr-only" htmlFor="product-url">Product link</label>
          <input
            id="product-url"
            type="url"
            inputMode="url"
            placeholder="https://www.amazon.in/dp/…"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn" type="submit" disabled={state.status === 'loading'}>
            {state.status === 'loading' ? 'Checking shops…' : 'Find it cheaper'}
          </button>
        </form>

        <div className="examples">
          <span>Try:</span>
          {EXAMPLES.map(([label, example]) => (
            <button className="chip" type="button" key={label} onClick={() => run(example)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      {state.status === 'loading' ? <LoadingOffers /> : null}

      {state.status === 'error' ? (
        (() => {
          const { title, hint } = friendlyMessage(state.error);
          return <Notice kind="error" title={title}>{hint}</Notice>;
        })()
      ) : null}

      {state.status === 'ready' ? (
        <ComparisonView comparison={state.comparison} onWatch={add} />
      ) : null}

      {state.status === 'idle' && alerts.length === 0 ? (
        <div className="card empty">
          <h3>Nothing to compare yet</h3>
          <p>Copy a product link from any shop above and paste it in. Nothing to install, no account needed.</p>
        </div>
      ) : null}

      {alertError ? <Notice kind="warn" title={alertError} /> : null}
      <Watchlist
        alerts={alerts}
        onRemove={(id) => void remove(id)}
        onOpen={run}
        onDeleteAll={() => void removeAll()}
      />

      {state.status === 'ready' ? (
        <footer className="footer">
          <p>{state.comparison.disclosure}</p>
          <p>
            Prices were read {new Date(state.comparison.generatedAt).toLocaleString()} and change constantly.
            Always confirm on the shop's own page before paying.
          </p>
        </footer>
      ) : null}
    </div>
  );
}
