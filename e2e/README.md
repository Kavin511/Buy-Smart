# End-to-end checks

## Mobile client (`mobile.spec.mjs`)

Runs the Android app's real component tree through React Native Web and drives
it in Chromium at phone dimensions. It exercises the actual screens, state
machine, API calls and user-facing copy.

**What it does not cover:** native modules, permissions dialogs, the Gradle
build, or anything platform-specific. Those need an emulator or a device — see
`RELEASE.md`.

```bash
# 1. API with fixture providers, allowing the RN web origin
cd packages/api && CORS_ORIGINS=http://localhost:4174 PORT=8787 npm start &

# 2. Export and serve the RN web build
cd packages/mobile
APP_VARIANT=development EXPO_PUBLIC_API_URL=http://localhost:8787 \
  npx expo export --platform web --output-dir dist-web --clear
npx serve dist-web -l 4174      # or: python3 -m http.server 4174

# 3. Run the checks
node e2e/mobile.spec.mjs
```

`CHROMIUM_PATH` overrides the browser binary; `RN_WEB_URL` overrides the origin.
