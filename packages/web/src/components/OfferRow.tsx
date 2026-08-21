import type { ReactNode } from 'react';
import type { MatchDto } from '@buy-smart/client';
import { deltaLabel, priceBreakdown, ratingLabel, verdictBadge } from '@buy-smart/client';
import { Badge, Thumb } from './Bits.tsx';

export function OfferRow({ match, isBest }: { match: MatchDto; isBest: boolean }): ReactNode {
  const badge = verdictBadge(match.verdict);
  const outOfStock = !match.offer.inStock;
  const rating = ratingLabel(match.offer);

  return (
    <div className={`offer${isBest ? ' best' : ''}${outOfStock ? ' oos' : ''}`}>
      <Thumb offer={match.offer} size="sm" />

      <div className="offer-main">
        <div className="offer-shop">
          {match.offer.marketplaceName}
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {isBest ? <Badge tone="good">Best value</Badge> : null}
          {outOfStock ? <Badge tone="bad">Out of stock</Badge> : null}
        </div>
        <div className="offer-title" title={match.offer.title}>{match.offer.title}</div>
        <div className="offer-note">
          {priceBreakdown(match.offer)}
          {rating ? ` · ${rating}` : ''}
          {match.offer.seller ? ` · sold by ${match.offer.seller}` : ''}
        </div>
        {match.reasons.length > 0 ? (
          <ul className="reasons">
            {match.reasons.slice(0, 3).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="offer-right">
        <div className="offer-price">{match.landedPrice.display}</div>
        <div className={`offer-delta ${match.cheaper ? 'cheap' : 'dear'}`}>{deltaLabel(match)}</div>
        <a
          className={`buy${outOfStock ? ' disabled' : ''}`}
          href={match.buyUrl}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
          aria-disabled={outOfStock}
        >
          {outOfStock ? 'Unavailable' : 'Buy'}
        </a>
      </div>
    </div>
  );
}
