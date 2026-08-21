# Compliance, and the parts that carry legal weight

This is not legal advice. It is a map of the decisions that were made in the
code, why, and which ones need a lawyer's sign-off before you launch a business
on them.

## Reading marketplace pages

`ALLOW_PAGE_READS` is **off by default**, and that is a deliberate product
decision rather than a cautious default.

Amazon and Flipkart both offer official affiliate APIs. Where an API exists, the
code uses it and never reads pages. For marketplaces without one, the fallback
reads only **structured data** — the `schema.org` JSON-LD and Open Graph blocks
that shops publish specifically for machines to consume. There is deliberately
no CSS-selector scraping of prices out of layout markup: it breaks on every
redesign, and a shopper shown a stale price is worse served than one shown no
price at all.

Before turning it on:

- **Read each marketplace's terms of service.** Several prohibit automated
  access outright. An affiliate agreement is a contract, and violating it can
  terminate the account that monetises your entire product.
- **Honour `robots.txt`.** `PoliteHttp` implements rate limiting, per-host
  concurrency caps, backoff and a real identifying user agent. It does **not**
  currently parse `robots.txt` — if you enable page reads for production, add
  that first.
- **Never circumvent anti-bot measures.** No CAPTCHA solving, no residential
  proxy rotation to dodge blocks, no spoofing a browser to defeat detection. Any
  of these turns a contract question into a computer-misuse question under the
  Indian IT Act, and the CFAA if you have US exposure.
- **A block is an answer.** If a marketplace blocks you, the correct response is
  to stop and pursue a partnership, not to evade it.

The sustainable version of this business runs on affiliate APIs and merchant
feeds. Page reading is a bridge to reach marketplaces that have not given you a
feed yet, not the foundation.

## Affiliate disclosure

Required, and implemented rather than optional:

- `AFFILIATE_DISCLOSURE` in `packages/core` is the single source of the wording,
  returned in every comparison response, and rendered on all three surfaces.
- Outbound links carry `rel="nofollow sponsored"`.
- Ranking is **strictly by landed price** and never influenced by commission
  rate. This is the promise the disclosure makes, and it is worth keeping even
  when it costs revenue — a comparison shopper who catches you ranking by payout
  does not come back.

India's ASCI guidelines for influencer and affiliate advertising require the
disclosure to be upfront and unmissable. The US FTC's endorsement guides say the
same. Keep it where it is; do not move it behind a link.

## Amazon Associates specifics

Amazon's operating agreement is the strictest of the programs here and the
easiest to breach by accident:

- **Price data must come from PA-API**, and displayed prices must be refreshed
  or removed within **24 hours**. The API's cache TTL defaults to 10 minutes,
  which is comfortably inside that, but if you raise `CACHE_TTL_MS` past 24
  hours you are in breach.
- **PA-API access requires qualifying sales first.** A brand-new Associates
  account cannot call it. This is why the provider registry falls back instead
  of failing — a fresh deployment genuinely will not have API access.
- Do not present Amazon prices as your own, and do not aggregate them into a
  downloadable dataset.

## Data protection

The system holds no personal data, by design and not by accident:

- **No accounts.** A watchlist is owned by a random id the client generates.
  There is no email, no password, no phone number, no name.
- **No browsing history.** The extension asks for `storage` and `activeTab`
  only. It sends the URL of the product page the shopper is actively looking at,
  and nothing else. It cannot read other tabs.
- **What is stored:** product price observations (facts about products, not
  people), watchlist rows keyed by that random id, and affiliate click records.

Under India's DPDP Act 2023 the random install id is arguably still personal
data if it can single out an individual, so treat it accordingly: honour
deletion requests (`DELETE /v1/alerts/:id` today; a "delete everything for this
id" endpoint is worth adding), and do not join click records to anything that
would re-identify someone. If you add accounts or push notifications later,
that changes and you will need a privacy policy, a consent flow, and a
retention schedule.

## Price accuracy

Prices move constantly and a comparison is a snapshot. The code is honest about
this in several specific ways, all of which are load-bearing and should not be
"tidied up":

- Every comparison carries the timestamp it was generated, and the UI shows it.
- Marketplaces that failed or timed out are reported, so the UI can say the list
  is **incomplete** rather than implying it is complete.
- Out-of-stock offers are shown but cannot be bought and can never be the
  recommendation — an unbuyable price is not a deal.
- Delivery fees are always visible, never folded silently into a total.
- Conditional discounts (a specific bank's card) are shown separately and never
  subtracted from the ranked price, because they are not available to most
  buyers.
- Where nothing is genuinely cheaper, the UI says so instead of promoting a
  variant.

Ship a visible "confirm the price on the shop's own page before paying"
disclaimer. It is already in the web footer.

## Trade marks

Marketplace names are used nominatively — to say truthfully which shop an offer
is from. That is generally permissible, but do not use marketplace logos in
marketing, do not imply endorsement or partnership, and do not build the
product's own branding out of theirs.

## Before you launch

- [ ] Legal review of every affiliate agreement you sign up to
- [ ] Written decision on page reads, per marketplace, with the ToS checked
- [ ] `robots.txt` parsing added if page reads are enabled
- [ ] Privacy policy and terms published
- [ ] A deletion path for a user's watchlist data
- [ ] Confirm `CACHE_TTL_MS` keeps Amazon prices under 24 hours old
- [ ] Monitoring on match quality — a wrong match is a refund and a lost user
