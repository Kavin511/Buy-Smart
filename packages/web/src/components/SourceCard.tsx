import type { ReactNode } from 'react';
import type { ComparisonDto } from '@buy-smart/client';
import { priceBreakdown, ratingLabel, relativeTime } from '@buy-smart/client';
import { Badge, Thumb } from './Bits.tsx';

export function SourceCard({ comparison }: { comparison: ComparisonDto }): ReactNode {
  const { source, priceHistory } = comparison;
  const rating = ratingLabel(source);

  return (
    <div className="card source">
      <Thumb offer={source} />
      <div className="source-body">
        <h3 className="source-title">{source.title}</h3>
        <div className="source-meta">
          <span>{source.marketplaceName}</span>
          {rating ? <span>{rating}</span> : null}
          {source.inStock ? null : <Badge tone="bad">Out of stock</Badge>}
          <span>checked {relativeTime(source.fetchedAt)}</span>
        </div>
        <div className="source-price">
          {source.price.display}
          {source.listPrice ? <span className="strike">{source.listPrice.display}</span> : null}
          {source.discountPercent ? <span className="off">{source.discountPercent}% off</span> : null}
        </div>
        <div className="source-meta" style={{ marginTop: 4 }}>
          {/* Only worth a line when there is actually a fee to disclose;
              otherwise it just repeats the price directly above it. */}
          {source.deliveryFee && source.deliveryFee.minor > 0 ? <span>{priceBreakdown(source)}</span> : null}
          {priceHistory ? (
            <Badge tone={priceHistory.verdict.tone === 'good' ? 'strong' : priceHistory.verdict.tone === 'bad' ? 'caution' : 'neutral'}>
              {priceHistory.verdict.label}
            </Badge>
          ) : null}
        </div>
      </div>
    </div>
  );
}
