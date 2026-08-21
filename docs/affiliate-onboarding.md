# Getting the affiliate credentials

Every value here is optional. Anything you leave blank produces a plain,
unmonetised link — the shopper can still buy the thing, you just do not earn on
it. That is the intended failure mode: losing a commission is always preferable
to breaking someone's checkout.

Fill these into `.env` (copy `.env.example`).

## Amazon Associates — `AMAZON_ASSOCIATES_TAG`

1. Apply at [affiliate-program.amazon.in](https://affiliate-program.amazon.in).
2. You get a tracking id like `yourname-21`. That alone monetises Amazon links.

**The catch that surprises everyone:** the Product Advertising API (PA-API),
which is how you legitimately read Amazon prices, is only granted **after your
account has made qualifying sales**. A brand-new account cannot call it. So:

- Day one: set `AMAZON_ASSOCIATES_TAG` only. Amazon links earn, and Amazon
  product data comes from fixtures or page reads.
- After your first qualifying sales: request PA-API access, then set
  `AMAZON_PAAPI_ACCESS_KEY` and `AMAZON_PAAPI_SECRET_KEY`. The provider registry
  switches to the official API automatically.

Amazon India's PA-API lives in the `eu-west-1` region on
`webservices.amazon.in`; the adapter already signs for both.

## Flipkart Affiliate — `FLIPKART_AFFILIATE_ID`, `FLIPKART_AFFILIATE_TOKEN`

Apply at [affiliate.flipkart.com](https://affiliate.flipkart.com). Approval
gives you both values at once, and they unlock the official product feed
immediately — no sales threshold. Flipkart is therefore the fastest route to
real, authoritative price data, and worth doing first.

Flipkart has periodically closed its direct affiliate program to new
applicants. If that is the case when you apply, reach it through Cuelinks or
EarnKaro instead.

## Cuelinks — `CUELINKS_CID`

One integration that monetises the long tail: Myntra, AJIO, Croma, Nykaa, Tata
CLiQ, Reliance Digital, Vijay Sales and several hundred more. Sign up at
[cuelinks.com](https://www.cuelinks.com), take your campaign id from the
dashboard.

This is the highest-leverage single credential in the file. Set it and seven
marketplaces start earning.

**EarnKaro** and **Admitad** are equivalent alternatives. If you use one, set
the per-network template variables instead, using `{url}` and `{clickId}`
placeholders:

```
MYNTRA_AFFILIATE_TEMPLATE=https://your-network.example/deep?url={url}&subid={clickId}
```

## Direct programs

Myntra, AJIO, Nykaa and Tata CLiQ all run their own programs, usually at better
rates than an aggregator. They need individual applications and each has its own
link format. Start on an aggregator, then migrate the marketplaces that earn
enough to justify the integration work — the per-network template variables
exist for exactly this migration.

## Checking it works

```bash
npm run dev:api
curl -s localhost:8787/health          # providerMode should read "live"
curl -s -X POST localhost:8787/v1/compare \
  -H 'content-type: application/json' \
  -d '{"url":"https://www.amazon.in/dp/B0CHX1W1XY"}' | jq '.matches[] | {shop: .offer.marketplaceName, monetised}'
```

Every row should show `"monetised": true`. Any `false` is a network you have not
configured yet — the link still works, it just earns nothing.

## How the money works

- You earn a percentage of each sale that comes through your link, typically
  1–10% depending on category. Electronics pay the least; fashion and beauty pay
  the most.
- Attribution runs on a cookie window — usually 24 hours for Amazon, longer
  elsewhere. If the shopper buys later in that window, you still earn.
- Our own click id travels in `ascsubtag` (Amazon), `affExtParam1` (Flipkart) or
  `subid` (aggregators) and comes back in the network's reports, so you can
  reconcile earnings against which comparisons actually converted.

A note on incentives: it is tempting to sort by commission rather than price.
Don't. The `/r/<clickId>` redirect gives you the data to see which shops convert
best, and the honest use of that data is negotiating better rates — not
reordering the list. Ranking stays by landed price.
