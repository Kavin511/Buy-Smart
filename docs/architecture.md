# Architecture

## Why the packages split this way

The unusual constraint is that the same logic has to run in three very different
places: a Node server, a browser extension content script injected into someone
else's page, and a React Native app on Hermes.

That is why **`packages/core` has zero runtime dependencies**. Not as a purity
exercise — it is what makes the marketplace registry and URL parsing usable in a
5 kB content script and in a Hermes bundle without pulling a server framework
into either. Anything that needs the network lives in `providers` instead, which
is also why search URL templates sit there rather than in `core`.

**`packages/client` owns the wire contract.** The API imports its DTO types, not
the other way round. Three clients consume that contract; if the types lived in
the server package, each client would end up with a hand-copied version, and
they would drift. This way the compiler fails the build the moment the server
stops satisfying what its clients are typed against.

## Why the backend has no dependencies

`node:http` to serve, `node:sqlite` to persist, and Node's native TypeScript
execution to run. No framework, no build step, no native compilation.

This is a real trade: no Fastify plugin ecosystem, and a hand-rolled router.
What it buys is worth more at this stage — `npm install` cannot fail on a native
build, there is no compile step between editing and running, and the entire
dependency-audit surface of the backend is Node itself.

`node:sqlite` over `better-sqlite3` specifically: identical capability for this
workload, no compilation toolchain required on any machine that runs it.

## Request flow

```
POST /v1/compare { url }
  │
  ├─ parseProductUrl ......... canonical ref; tracking + foreign tags stripped
  ├─ TtlCache.fetch ......... keyed on the canonical ref, not the raw URL
  │     └─ single-flight: N simultaneous requests → one fan-out
  │
  ├─ registry.lookup ........ the source offer
  ├─ recordPrice ............ history accumulates as a side effect of use
  │
  ├─ searchQueryForOffer .... "Sony WH-1000XM5 Wireless ... Headphones" → "Sony wh-1000xm5"
  ├─ registry.searchAll ..... parallel, per-provider deadline, failures collected
  │
  ├─ buildComparison
  │     ├─ rankMatches ...... veto-first matching
  │     ├─ landedPrice ...... price + delivery − automatic discounts
  │     └─ affiliate links .. per marketplace network
  │
  └─ recordClicks ........... so /r/<clickId> can resolve later
```

Two caching decisions worth knowing:

**Cache keys are canonical product refs, not URLs.** The same iPhone shared from
WhatsApp, from a Google result and from the Amazon app arrives as three
different URLs. Keyed on the raw URL that is three cache misses and three
fan-outs; keyed on `amazon_in:B0CHX1W1XY` it is one.

**Single-flight matters more than the cache.** A comparison endpoint gets
hammered with the same trending product. Without de-duplication, ten
simultaneous requests become ten parallel fan-outs across ten marketplaces — a
hundred outbound requests for one answer, which is both slow and the fastest
route to being rate-limited.

## Failure isolation

One slow marketplace must never hold up a comparison. Each provider gets its own
deadline; failures are collected rather than thrown; and the failed list travels
all the way to the UI, which says *"we could not reach Croma, there may be a
better price we have not seen"* rather than silently implying the list is
complete.

The same principle inside a provider: in HTML search, one failing product page
is dropped, not allowed to take the whole marketplace's results down with it.

## Affiliate links are never handed out directly

Clients receive `/r/<clickId>`. This:

- keeps attribution in one place, so click data is reconcilable;
- lets a network's link format change without invalidating links already sent to
  clients;
- keeps affiliate credentials out of public API responses entirely.

## Storage

Two implementations behind one interface, verified by a single shared parity
suite. The in-memory store is not a stub — it is what tests and a
credential-free `npm run dev` actually run on — so any behavioural divergence
from SQLite would only ever show up in production.

Price history is the one thing that genuinely must survive a restart: it
accumulates over weeks and cannot be re-derived. Consecutive identical
observations are collapsed, because a run of 200 identical points says nothing a
single timestamped point does not.

## Extension: thin content script

All the intelligence lives in the service worker. The content script holds no
credentials, knows nothing about marketplaces or the API, and imports nothing —
it reports its URL and renders what it is told.

- Smaller injected footprint in someone else's page, and no credentials there.
- A new marketplace ships without touching code that runs in page context.
- Content scripts are injected as **classic scripts**, so any `import` fails at
  runtime with nothing in the extension's error surface to explain it. Having no
  imports at all sidesteps the whole class of problem; `scripts/verify.mjs`
  asserts it stays that way.

The widget renders into a **closed** shadow root. Marketplace stylesheets are
global and aggressive; without encapsulation the widget inherits their resets
and `!important` rules and looks broken on every other site.

## Known weak points

- **Live search coverage.** Amazon and Flipkart have official APIs. Everything
  else depends on reading public product pages, which works but needs ongoing
  maintenance and carries the constraints in [compliance.md](compliance.md).
- **In-process cache and rate limiter.** Both are per-instance. Horizontal
  scaling needs them moved to Redis, or one instance's limit is really N.
- **The alert sweep is in-process too.** Two instances means two sweeps. It
  belongs in a single scheduled worker before you scale out.
- **No image comparison** in matching. See [matching.md](matching.md).
