import { useState, type ReactNode } from 'react';

export function AlertForm({
  url, currentMinor, onSubmit,
}: {
  url: string;
  currentMinor: number;
  onSubmit: (url: string, target: number) => Promise<void>;
}): ReactNode {
  // Default to a 5% drop off the best price we found: low enough to be
  // plausible, high enough to be worth a notification.
  const suggested = Math.max(1, Math.round((currentMinor / 100) * 0.95));
  const [target, setTarget] = useState(String(suggested));
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="alert-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const value = Number(target);
        if (!Number.isFinite(value) || value <= 0) return;
        setBusy(true);
        await onSubmit(url, value);
        setBusy(false);
        setSaved(true);
      }}
    >
      <label htmlFor="target-price">Notify me under ₹</label>
      <input
        id="target-price"
        type="number"
        min={1}
        step={1}
        value={target}
        onChange={(event) => { setTarget(event.target.value); setSaved(false); }}
      />
      <button className="btn btn-ghost" type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Watch this price'}
      </button>
      {saved ? <span style={{ fontSize: 13, color: 'var(--good)' }}>Added to your watchlist.</span> : null}
    </form>
  );
}
