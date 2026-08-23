# Releasing

Two things ship: the **web app** (a static bundle plus the API) and the
**Android app**. This is what each needs, what is already handled, and what is
still genuinely unverified.

---

> **Release ready is not production ready.** This document covers shipping a
> build. The operational gaps that separate "it ships" from "it can carry real
> traffic and real money" are in [Production readiness](#production-readiness) at
> the end — read that before pointing users at it.

## Status

| | Web | Android |
|---|---|---|
| Builds reproducibly | yes | yes (Metro bundle verified) |
| Runs and behaves correctly | yes — 10 e2e checks under the production CSP | yes — 10 e2e checks via React Native Web |
| Icons, splash, manifest | yes | yes |
| Security headers / permissions | yes | yes — INTERNET + POST_NOTIFICATIONS only |
| Error boundary | yes | yes |
| Push notifications | n/a | code complete, needs credentials |
| **Verified on the target runtime** | **yes** | **no — never run on a device or emulator** |
| Crash reporting | no | no |

The one honest gap on Android is the last two rows. Everything else is done.

### Why Android was never run natively here

The environment this was built in has no `/dev/kvm` (so no emulator) and its
network policy blocks `dl.google.com`, which hosts both the Android SDK and the
Android Gradle Plugin. A native build was therefore impossible, not skipped.

React Native Web was used instead: it runs the app's *real* component tree,
state machine, API calls and copy in a browser at phone dimensions. That catches
logic, layout and copy bugs. It cannot catch native-module problems, permission
dialogs, or Gradle configuration. **Run the two commands in the next section
before shipping.**

---

## Android

### 1. Run it natively (do this first)

On any machine with the Android SDK and access to Google's Maven repo:

```bash
npm ci
cd packages/mobile

# Emulator (needs KVM on Linux, or use a physical device)
npx expo run:android

# Or a real APK to sideload
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
```

Check specifically what the browser run could not:

- [ ] The clipboard prompt appears without a system paste banner, and tapping it
      pastes correctly. **This is the highest-risk item** — the detection path
      (`hasUrlAsync` on iOS, `hasStringAsync` elsewhere) is platform-specific and
      was never exercised on a device.
- [ ] The notification permission dialog appears when tapping *Watch*, not at
      launch, and declining leaves the app usable.
- [ ] A push notification arrives and opens straight to the product.
- [ ] The splash screen shows the mark, and the adaptive icon is not cropped on
      a round-icon launcher.
- [ ] `buysmart://compare?url=…` opens the app and starts a comparison.
- [ ] Back-button behaviour and edge-to-edge insets look right.
- [ ] **Watchlist → Delete my data** actually deletes. The confirmation uses
      `Alert.alert`, which React Native Web does not implement, so the browser
      run could only verify that the button renders — not that confirming it
      calls the server. The endpoint itself is covered by unit tests.

### 2. Set the real values

Placeholders that must change:

| Where | Placeholder | Set to |
|---|---|---|
| `eas.json` → production `EXPO_PUBLIC_API_URL` | `https://api.buysmart.example` | your API origin |
| `app.config.ts` bundle ids | `com.buysmart.app` | your reverse-domain id |
| `EXPO_PUBLIC_WEB_DOMAIN` | unset | your verified domain, for App Links |

The config **refuses to build a release against `http://`** — Android blocks
cleartext from API 28 and iOS ATS blocks it, so an http API fails on device even
if it resolves. Leave that guard in place.

### 3. Push notifications

The pipeline is complete: permission request, token registration
(`POST /v1/devices`), and Expo Push delivery from the hourly alert sweep. Expo
fronts both FCM and APNs, so this is one integration rather than two.

To turn delivery on:

1. Create the EAS project (`eas init`) — this writes the `projectId` the client
   needs to mint a push token.
2. Upload FCM V1 credentials for Android (`eas credentials`). Android needs a
   Firebase project; there is no way around it.
3. Set `EXPO_ACCESS_TOKEN` on the API.

Until step 3, `GET /health` reports `pushEnabled: false`, the sweep logs instead
of sending, and the app tells the user plainly that notifications are not
switched on. Nothing silently pretends to work.

### 4. Build and submit

```bash
npm i -g eas-cli && eas login
eas build --platform android --profile production   # emits an .aab
eas submit --platform android --profile production  # uploads to the internal track
```

`production` sets `autoIncrement`, so `versionCode` advances per build. Play
rejects a duplicate.

### 5. Play Console requirements

**Data safety** — answer it from what the code actually does:

| Question | Answer |
|---|---|
| Does the app collect data? | Yes |
| What? | *App activity* → the product links a user compares, and their watchlist |
| Linked to identity? | No — a random per-install id owns the watchlist. No email, no account, no phone number |
| Used for tracking? | No |
| Shared with third parties? | No. Affiliate networks see a click, not a user |
| Encrypted in transit? | Yes — HTTPS only, cleartext is blocked at build time |
| Can users request deletion? | Yes — in-app, Watchlist → *Delete my data* |

**Still needed before you can submit:**

- [ ] A **published privacy policy URL**. Both stores require it and it is the
      only hard blocker left that is not code.
- [x] An **account/data deletion path** — done. `DELETE /v1/me` erases the
      watchlist and push tokens for an install, reachable in-app from the
      Watchlist screen (and the web watchlist). Price observations are kept:
      they are facts about products, not people, and are not keyed to anyone.
- [ ] Store listing: description, feature graphic, at least two screenshots.
- [ ] Confirm the affiliate disclosure is visible in screenshots — Play has
      rejected comparison apps for undisclosed monetisation.

### 6. Before you go public

- [ ] Wire a crash reporter (Sentry or Crashlytics). The `ErrorBoundary` already
      takes an `onError` hook for exactly this. Shipping without it means the
      first crash report you get is a one-star review.
- [ ] Roll out via the internal track, then a staged percentage. Not straight to
      production.

---

## Web

### Build and deploy

```bash
VITE_API_URL=https://api.buysmart.example npm run build -w @buy-smart/web
# deploy packages/web/dist
```

The build emits `dist/_headers` (Netlify / Cloudflare Pages format) with a CSP,
HSTS, frame denial, a permissions policy, and cache rules. **The CSP names the
API origin in `connect-src`, derived from the same `VITE_API_URL` the bundle was
built with** — that is deliberate, because a mismatch fails closed and blocks
every comparison while the build looks fine. `npm run e2e:web` serves the bundle
with those exact headers and would catch it.

For other hosts, translate the `/*` block from `dist/_headers`:

<details>
<summary>nginx</summary>

```nginx
location / {
  try_files $uri /index.html;                      # SPA fallback
  add_header Content-Security-Policy "<copy from dist/_headers>" always;
  add_header X-Content-Type-Options nosniff always;
  add_header X-Frame-Options DENY always;
  add_header Referrer-Policy strict-origin-when-cross-origin always;
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}
location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
location = /index.html { add_header Cache-Control "public, max-age=0, must-revalidate"; }
```
</details>

Source maps are emitted but **not** referenced by the bundle (`sourcemap:
'hidden'`), so upload them to your error reporter and do not serve them.

### API

```bash
DATABASE_PATH=/var/lib/buysmart/prices.db \
CORS_ORIGINS=https://buysmart.example \
PUBLIC_BASE_URL=https://api.buysmart.example \
npm run start -w @buy-smart/api
```

- `DATABASE_PATH` is not optional in production. Without it price history lives
  in memory and is lost on every restart, and it cannot be re-derived.
- Put it behind TLS. The service speaks plain HTTP by design and expects a
  terminating proxy.
- `CACHE_TTL_MS` must stay under 24 hours or you breach Amazon's price-freshness
  rule (see `docs/compliance.md`).
- The cache, the rate limiter and the alert sweep are all in-process. One
  instance is correct today; scaling out needs Redis for the first two and a
  single scheduled worker for the third.

### Web checklist

- [ ] Publish the privacy policy and terms; link them in the footer.
- [ ] Replace the `buysmart.example` canonical URL in `index.html`.
- [ ] Point `robots.txt`'s `Sitemap:` at the absolute URL.
- [ ] Add an error reporter to `ErrorBoundary`'s `onError`.

---

## Not built

Stated plainly so nobody finds out at the wrong moment:

- **iOS.** The code is cross-platform and the config has the iOS privacy
  manifest, but nothing was built, run or submitted for it.
- **The mobile share sheet.** Clipboard and deep links work. Accepting an
  Android `ACTION_SEND` intent needs `expo-share-intent` and a native build.
- **Live marketplace coverage beyond Amazon and Flipkart.** The rest depend on
  reading public product pages, which is off by default. Read
  `docs/compliance.md` before enabling it.
- **Refurbished and grey-market listings** are not distinguished from new stock.
  This is the gap most likely to cost a user real money.

---

## Production readiness

Shipping a correct build and running a service are different problems. What
follows is the gap, worst first.

### Handled

- A production process **refuses to start** if it would serve fixture prices.
  With no credentials the registry falls back to the demo catalog, and shoppers
  would be spending real money on invented numbers. `ALLOW_FIXTURE_DATA=true`
  exists for a staging box that wants that on purpose.
- Both apps show an unmissable warning when the server is on demo data — the
  small badge was not enough, and mobile showed nothing at all.
- Click records and price series are pruned daily. Both grew without bound for
  the life of the deployment.
- Graceful shutdown, bounded request bodies, per-IP rate limiting, no internal
  errors leaked to clients, no affiliate credentials in responses.

### Blocking, in order

1. **No observability.** No metrics, no tracing, no error reporting, no
   alerting. You would learn about an outage from a review. Nothing else on this
   list matters until you can see the service.
2. **`node:sqlite` is an experimental Node API** — it prints
   `ExperimentalWarning: SQLite ... might change at any time`. It was the right
   call for zero-dependency development; for production either pin the Node
   minor deliberately, or move to Postgres. Also: there is no backup, no
   replication, and price history cannot be reconstructed if the file is lost.
3. **Single instance only.** The cache, the rate limiter and the alert sweep are
   all in-process. Two instances means the rate limit is really 2N and the sweep
   runs twice. Horizontal scaling needs Redis for the first two and a single
   scheduled worker for the third.
4. **Live data coverage.** Only Amazon and Flipkart have official APIs, and
   Amazon's requires qualifying sales first. Everything else needs page reads,
   which are off by default and carry the constraints in
   [compliance.md](docs/compliance.md) — including `robots.txt` parsing, which is
   not implemented.
5. **No match-quality monitoring.** The matcher is the product. A regression that
   makes it return nothing, or worse return wrong products, would pass every test
   and every health check. Sample and review real comparisons.
6. **Abuse.** Per-IP rate limiting is all there is. A comparison is an expensive
   fan-out, which makes it a cheap way to burn your marketplace quota.
7. **No load testing.** The concurrency and timeout numbers are reasoned, not
   measured.
8. **Legal.** Privacy policy and terms are unpublished. See
   [compliance.md](docs/compliance.md) for the affiliate-agreement obligations,
   which are contractual, not advisory.
