import type { ReactNode } from 'react';
import type { ComparisonDto } from '@buy-smart/client';

/**
 * The headline number.
 *
 * When nothing is genuinely cheaper this says so plainly rather than dressing
 * up a variant or an out-of-stock listing as a win — a comparison tool that
 * always finds a saving is one nobody can trust twice.
 */
export function SavingsHero({ comparison }: { comparison: ComparisonDto }): ReactNode {
  const { best, savings, savingsPercent, matches } = comparison;

  if (!best || savings.minor === 0) {
    const anyMatch = matches.length > 0;
    return (
      <div className="savings none">
        <div className="savings-amount">{anyMatch ? 'Already the best price' : 'No other shop has it'}</div>
        <p className="savings-copy">
          {anyMatch
            ? 'We checked the other shops that stock this and none of them beat it once delivery is counted.'
            : 'We could not find this exact product on any other shop we cover. It may be an exclusive.'}
        </p>
      </div>
    );
  }

  return (
    <div className="savings">
      <div className="savings-amount">Save {savings.display}</div>
      <p className="savings-copy">
        The same product is <strong>{best.offer.marketplaceName}</strong> at{' '}
        <strong>{best.landedPrice.display}</strong> delivered — {savingsPercent}% less than the link you pasted.
      </p>
      <a className="buy" href={best.buyUrl} target="_blank" rel="noopener noreferrer nofollow sponsored">
        Buy at {best.offer.marketplaceName}
      </a>
    </div>
  );
}
