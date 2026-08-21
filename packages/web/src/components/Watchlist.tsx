import type { ReactNode } from 'react';
import type { AlertDto } from '@buy-smart/client';
import { relativeTime } from '@buy-smart/client';

export function Watchlist({
  alerts, onRemove, onOpen, onDeleteAll,
}: {
  alerts: readonly AlertDto[];
  onRemove: (id: string) => void;
  onOpen: (url: string) => void;
  onDeleteAll: () => void;
}): ReactNode {
  if (alerts.length === 0) return null;

  return (
    <section className="section">
      <div className="section-head">
        <h3>Your watchlist</h3>
        <span className="count">{alerts.length} {alerts.length === 1 ? 'product' : 'products'}</span>
      </div>
      <div className="card">
        {alerts.map((alert) => (
          <div className="watch-row" key={alert.id}>
            <div className="watch-main">
              <div className="watch-title" title={alert.productTitle}>{alert.productTitle}</div>
              <div className="watch-target">
                under {alert.targetPrice.display} · added {relativeTime(alert.createdAt)}
                {alert.lastSeenPrice ? ` · last seen ${alert.lastSeenPrice.display}` : ''}
              </div>
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => onOpen(alert.url)}>
              Compare
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => onRemove(alert.id)} aria-label={`Stop watching ${alert.productTitle}`}>
              Remove
            </button>
          </div>
        ))}
      </div>
      <p style={{ marginTop: 10, fontSize: 12.5 }}>
        <button
          className="btn btn-ghost"
          type="button"
          onClick={() => {
            // Irreversible, so it asks first. Required by both app stores and
            // the right default regardless of them.
            if (window.confirm('Delete your watchlist and stop all price alerts? This cannot be undone.')) {
              onDeleteAll();
            }
          }}
        >
          Delete my data
        </button>
      </p>
    </section>
  );
}
