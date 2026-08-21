import type { ExpoConfig } from 'expo/config';

/**
 * Dynamic Expo config.
 *
 * The API URL is a build-time input, not a checked-in constant. The previous
 * `app.json` hardcoded `http://localhost:8787`, which on a real device points at
 * the phone itself — the app could never have worked outside a simulator on the
 * dev machine.
 *
 * Cleartext HTTP stays off: Android blocks it by default from API 28 and iOS ATS
 * blocks it too, so an http:// API would fail on device even if it resolved.
 * Localhost is allowed only in development, where a tunnel or adb reverse makes
 * it reachable.
 */
const isDevelopment = process.env['APP_VARIANT'] === 'development';

const apiUrl =
  process.env['EXPO_PUBLIC_API_URL'] ??
  (isDevelopment ? 'http://localhost:8787' : 'https://api.buysmart.example');

if (!isDevelopment && apiUrl.startsWith('http://')) {
  throw new Error(
    `Refusing to build a release pointing at cleartext HTTP (${apiUrl}). ` +
      'Set EXPO_PUBLIC_API_URL to an https:// origin.',
  );
}

/**
 * Optional verified web domain for App Links / Universal Links.
 *
 * Left unset on purpose: an unverifiable placeholder host produces an intent
 * filter Android silently fails to verify, which looks like a working deep link
 * in the manifest and never fires. The `buysmart://` scheme works regardless.
 */
const webDomain = process.env['EXPO_PUBLIC_WEB_DOMAIN'];

const config: ExpoConfig = {
  name: isDevelopment ? 'Buy Smart (dev)' : 'Buy Smart',
  slug: 'buy-smart',
  version: '0.1.0',
  orientation: 'portrait',
  scheme: 'buysmart',
  userInterfaceStyle: 'automatic',
  newArchEnabled: true,
  icon: './assets/icon.png',
  assetBundlePatterns: ['**/*'],

  ios: {
    supportsTablet: true,
    bundleIdentifier: isDevelopment ? 'com.buysmart.app.dev' : 'com.buysmart.app',
    buildNumber: '1',
    ...(webDomain ? { associatedDomains: [`applinks:${webDomain}`] } : {}),
    infoPlist: {
      // No cleartext exceptions in release. Nothing is tracked, so no ATT prompt.
      NSAllowsArbitraryLoads: false,
      ITSAppUsesNonExemptEncryption: false,
    },
    privacyManifests: {
      // Required by App Store review since 2024. AsyncStorage is the only
      // reason we touch a "required reason" API, and it is for our own state.
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        },
      ],
    },
  },

  android: {
    package: isDevelopment ? 'com.buysmart.app.dev' : 'com.buysmart.app',
    versionCode: 1,
    edgeToEdgeEnabled: true,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#2f5bd7',
    },
    // Only what the app actually uses. No location, no contacts, no storage.
    permissions: ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS'],
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
    ...(webDomain
      ? {
          intentFilters: [
            {
              action: 'VIEW',
              autoVerify: true,
              data: [{ scheme: 'https', host: webDomain, pathPrefix: '/compare' }],
              category: ['BROWSABLE', 'DEFAULT'],
            },
          ],
        }
      : {}),
  },

  web: {
    bundler: 'metro',
    favicon: './assets/favicon.png',
    output: 'single',
  },

  plugins: [
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        backgroundColor: '#2f5bd7',
        dark: { backgroundColor: '#0b1120' },
        imageWidth: 180,
        resizeMode: 'contain',
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#2f5bd7',
      },
    ],
  ],

  extra: {
    apiUrl,
    ...(webDomain ? { webDomain } : {}),
  },
};

export default config;
