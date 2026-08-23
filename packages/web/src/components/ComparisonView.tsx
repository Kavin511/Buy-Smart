import type { ReactNode } from 'react';
import type { ComparisonDto } from '@buy-smart/client';
import { SourceCard } from './SourceCard.tsx';
import { SavingsHero } from './SavingsHero.tsx';
import { OfferRow } from './OfferRow.tsx';
import { Notice } from './Bits.tsx';
import { AlertForm } from './AlertForm.tsx';

export function ComparisonView({
  comparison, onWatch,
}: { comparison: ComparisonDto; onWatch: (url: string, target: number) => Promise<void> }): ReactNode {
  // The API already groups same-product matches ahead of variants; split them
  // into visibly separate sections so a different colour can never be mistaken
  // for the product the shopper asked for.
  const same = comparison.matches.filter((m) => m.verdict !== 'variant');
  const variants = comparison.matches.filter((m) => m.verdict === 'variant');

  return (
    <>
      {comparison.dataSource === 'fixture' ? (
        <div className="section">
          <Notice kind="warn" title="These are demo prices, not real offers">
            This site is pointed at a server with no live marketplace data. The figures below are
            sample data for demonstration — please don't make a purchase based on them.
          </Notice>
        </div>
      ) : null}

      <SourceCard comparison={comparison} />
      <SavingsHero comparison={comparison} />

      {comparison.incompleteMarketplaces.length > 0 ? (
        <div className="section">
          <Notice kind="warn" title="This list may be incomplete">
            We could not reach {comparison.incompleteMarketplaces.join(', ')} just now, so there may be a
            better price we have not seen.
          </Notice>
        </div>
      ) : null}

      {same.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h3>Same product elsewhere</h3>
            <span className="count">{same.length} {same.length === 1 ? 'shop' : 'shops'}</span>
          </div>
          <div className="card offers">
            {same.map((match) => (
              <OfferRow
                key={`${match.offer.marketplace}:${match.offer.productId}`}
                match={match}
                isBest={comparison.best?.offer.productId === match.offer.productId
                  && comparison.best?.offer.marketplace === match.offer.marketplace}
              />
            ))}
          </div>
        </section>
      ) : null}

      {variants.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h3>Other variants</h3>
            <span className="count">a different colour, size or pack — check before buying</span>
          </div>
          <div className="card offers">
            {variants.map((match) => (
              <OfferRow key={`${match.offer.marketplace}:${match.offer.productId}`} match={match} isBest={false} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="section">
        <div className="section-head">
          <h3>Tell me when it drops</h3>
        </div>
        <div className="card">
          <AlertForm
            url={comparison.source.url}
            currentMinor={(comparison.best ?? { landedPrice: comparison.source.price }).landedPrice.minor}
            onSubmit={onWatch}
          />
        </div>
      </section>
    </>
  );
}
