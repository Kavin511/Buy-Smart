# Buy Smart

Share a product link. Get the same product, cheaper, on another shop — ranked by
what you actually pay, delivery included. Web, mobile, and browser extension
from one codebase.

```
┌──────────┐  ┌───────────┐  ┌──────────┐
│   web    │  │ extension │  │  mobile  │      React 19 / React Native
└────┬─────┘  └─────┬─────┘  └────┬─────┘
     └──────────────┼─────────────┘
                    ▼
          @buy-smart/client                    wire contract + typed client
                    ▼
          @buy-smart/api                       compare, search, alerts, redirects
              ▼           ▼
   @buy-smart/core   @buy-smart/providers      matching engine   marketplace adapters
```

## Try it in one minute

No accounts, no API keys, no network calls to any marketplace.

```bash
npm install
npm run dev:api          # http://localhost:8787
npm run dev:web          # http://localhost:5173
```

Open the web app and click one of the example products. The API starts in
**fixture mode**, serving a local catalog of deliberately messy listings — the
same product titled differently on each shop, one with a delivery fee, one out
of stock, one in the wrong colour, one that is an accessory. That is enough to
exercise the whole matching path, and it means CI tests the real request flow
without touching anyone's servers.

## What it actually does

Given `https://www.amazon.in/dp/B0CHX1W1XY`:

1. **Identify.** Parse the URL to a canonical product — marketplace, product id,
   variant — and throw away tracking parameters and anyone else's affiliate tag.
2. **Distil a query.** `Apple iPhone 15 (128 GB) - Blue` becomes
   `Apple iphone 15 128gb blue`; a title with a model number reduces much
   further — `Sony WH-1000XM5 Wireless Noise Cancelling Headphones, 30 Hours
   Battery` becomes just `Sony wh-1000xm5`. Sending a full padded title to
   another shop's search box finds nothing.
3. **Fan out.** Query every marketplace that sells this category, in parallel,
   each with its own deadline. Failures are collected, not thrown.
4. **Match.** Decide which results are genuinely the same product (below).
5. **Price.** Rank on *landed* price — price + delivery − automatic discounts.
6. **Monetise.** Attach an affiliate link, served through a tracked redirect.

## The matching engine is the product

Anyone can list cheaper prices. The hard part is not showing a shopper a 256 GB
phone when they asked about a 128 GB one, or a phone *case* because it shares
five words with the phone.

Matching is **veto-first**. Signals — barcode, model number, brand, title
similarity, attribute agreement, price plausibility — blend into a confidence
score, but any single hard contradiction overrides the blend:

| Situation | Result |
|---|---|
| Same GTIN/barcode | `exact`, immediately — nothing outvotes a barcode |
| `WH-1000XM5` vs `Wh1000XM5` | `exact` — model numbers compare with separators stripped |
| 128 GB vs 256 GB | `different` — hard attribute conflict, however similar the titles |
| Blue vs Black | `variant` — shown, labelled, never counted as a saving |
| 650 ml vs 650 ml × 2 | `different` — a silent absence of "pack of" means one unit |
| ₹799 case vs ₹71,999 phone | `different` — implausible price ratio |
| Apple vs Samsung | `different` — brand is a gate, not a score |

Two rules keep the headline number honest:

- **Rank on landed price.** A ₹200-cheaper listing with ₹99 delivery is not
  ₹200 cheaper.
- **Only `exact` and `likely` matches can produce an advertised saving.** A
  cheaper other-colour listing is shown in its own section and never sold as
  "save ₹4,000" — that saving is not real for someone who wanted the blue one.

See [docs/matching.md](docs/matching.md) for the signals and thresholds.

## Going live

Fixture mode is the default so nothing has to be configured to run. Real prices
need credentials, and reading marketplace pages is opt-in:

```bash
cp .env.example .env      # fill in what you have; blanks stay unmonetised
```

| Set this | Effect |
|---|---|
| `AMAZON_ASSOCIATES_TAG` | Amazon links earn commission |
| `AMAZON_PAAPI_*` | Authoritative Amazon prices via the official API |
| `FLIPKART_AFFILIATE_*` | Flipkart's official product feed |
| `CUELINKS_CID` | Monetises the long tail in one integration |
| `ALLOW_PAGE_READS=true` | Read public product pages where no API exists |
| `DATABASE_PATH` | Persist price history (otherwise memory-only) |

Anything left blank degrades gracefully: a marketplace with no API falls back to
fixtures rather than failing, and a missing affiliate program produces a plain
link rather than a broken one. **Read [docs/compliance.md](docs/compliance.md)
before enabling `ALLOW_PAGE_READS`** — it has legal and operational weight.

Getting the credentials themselves:
[docs/affiliate-onboarding.md](docs/affiliate-onboarding.md).

## Packages

| Package | What it is |
|---|---|
| `packages/core` | Identity, normalization, matching, pricing, affiliate links. Zero dependencies, so the same code runs server-side, in a content script, and in React Native. |
| `packages/providers` | Marketplace adapters: Amazon PA-API (with SigV4), Flipkart's feed, schema.org extraction, local fixtures. |
| `packages/client` | The wire contract and typed client. Owns the DTOs; the API imports them, so the compiler catches drift. |
| `packages/api` | HTTP service on `node:http` + `node:sqlite`. No dependencies, no build step. |
| `packages/web` | React 19 + Vite. |
| `packages/extension` | Manifest V3 for Chrome, Edge and Firefox. |
| `packages/mobile` | Expo SDK 54 / React Native 0.81. |

The backend has **no runtime dependencies at all** — `node:http` to serve,
`node:sqlite` to persist, and Node's native TypeScript execution to run. There
is no build step and nothing to compile natively.

## Commands

```bash
npm test                 # 173 unit tests across core, providers, client, api
npm run e2e:web          # web app under its production CSP (needs a built bundle)
npm run e2e:mobile       # the React Native tree driven in a browser
npm run typecheck        # all seven packages
npm run build            # web bundle + both extension packages
npm run dev:api          # API with --watch
npm run dev:web          # web app
npm run dev:extension    # extension, rebuilding on change
npm run dev:mobile       # Expo
```

Load the extension from `packages/extension/dist-chrome` via
`chrome://extensions` → *Load unpacked* (or `dist-firefox` via
`about:debugging`).

## API

| | |
|---|---|
| `POST /v1/compare` | `{ url }` → source, ranked matches, savings, price history |
| `POST /v1/resolve` | `{ url }` → just the product, for the extension badge |
| `GET /v1/search?q=` | text search across marketplaces |
| `GET /v1/products/:refKey/history` | recorded price series |
| `POST/GET/DELETE /v1/alerts` | price watchlist, owned by an `x-user-id` header |
| `POST /v1/devices` | register a push token for price-drop alerts |
| `DELETE /v1/me` | erase everything held for this install |
| `GET /r/:clickId` | tracked affiliate redirect |
| `GET /health` | readiness and which provider mode is live |

Clients never receive a raw affiliate URL — they get `/r/<clickId>`, which keeps
attribution in one place and credentials out of public responses.

## Privacy

There are no accounts. A watchlist is owned by a random id the client generates
and keeps; it means nothing outside that install. No email, no password, no
browsing history. The extension asks for `storage` and `activeTab` and nothing
else. See [docs/compliance.md](docs/compliance.md).

## What is not built yet

Honest list, so nobody discovers these the hard way:

- **iOS.** The code is cross-platform and the config carries the iOS privacy
  manifest, but nothing has been built, run or submitted for it.
- **The mobile share sheet.** Clipboard detection and deep links work today.
  Accepting an Android `ACTION_SEND` intent or an iOS share extension needs a
  native dev build and a config plugin.
- **Live search coverage.** Amazon and Flipkart have official APIs. The rest
  rely on reading public product pages, which works but needs ongoing
  maintenance — see [docs/compliance.md](docs/compliance.md).
- **Native Android verification.** The app's real component tree is driven in a
  browser by `npm run e2e:mobile`, which covers logic, layout and copy — but it
  has never run on a device or emulator, so native modules, permission dialogs
  and the Gradle build are unverified. See [RELEASE.md](RELEASE.md).
- **Crash reporting.** `ErrorBoundary` takes an `onError` hook on both web and
  mobile; nothing is wired to it yet.

## Production readiness

Shipping and operating are different bars. A production process now refuses to
start rather than serve demo prices to real shoppers, and both apps warn loudly
when a server is on demo data. The remaining gaps — observability, the
experimental `node:sqlite` dependency, single-instance state, and match-quality
monitoring — are enumerated in
[RELEASE.md](RELEASE.md#production-readiness). Read that before pointing real
users at it.

## Releasing

See [RELEASE.md](RELEASE.md) for what each surface needs, the Play Data Safety
answers, and an honest list of what is still unverified.

## Licence

MIT.
