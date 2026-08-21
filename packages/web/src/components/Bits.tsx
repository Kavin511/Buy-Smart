import type { ReactNode } from 'react';
import type { OfferDto } from '@buy-smart/client';

export function Thumb({ offer, size = 'lg' }: { offer: OfferDto; size?: 'lg' | 'sm' }): ReactNode {
  const className = size === 'lg' ? 'thumb' : 'offer-thumb';
  if (!offer.imageUrl) {
    return (
      <div className={`${className} thumb-blank`} aria-hidden="true">
        📦
      </div>
    );
  }
  return (
    <img
      className={className}
      src={offer.imageUrl}
      alt=""
      loading="lazy"
      // A dead image URL must not leave a broken-image glyph in the layout.
      onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
    />
  );
}

export function Badge({ tone, children }: { tone: string; children: ReactNode }): ReactNode {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Notice({
  kind, title, children,
}: { kind: 'error' | 'warn'; title: string; children?: ReactNode }): ReactNode {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <h4>{title}</h4>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function LoadingOffers(): ReactNode {
  return (
    <div className="card offers" aria-busy="true" aria-label="Checking other shops">
      {[0, 1, 2].map((row) => (
        <div className="skeleton-row" key={row}>
          <div className="sk" style={{ width: 52, height: 52 }} />
          <div>
            <div className="sk" style={{ height: 13, width: '38%', marginBottom: 7 }} />
            <div className="sk" style={{ height: 11, width: '66%' }} />
          </div>
          <div className="sk" style={{ height: 20, width: 84 }} />
        </div>
      ))}
    </div>
  );
}
