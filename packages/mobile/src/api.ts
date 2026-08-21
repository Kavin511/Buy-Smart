import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { BuySmartClient, generateUserId } from '@buy-smart/client';

const USER_ID_KEY = 'buysmart.userId';

/**
 * API base URL.
 *
 * `app.json` -> `extra.apiUrl` for the checked-in default, overridable with
 * EXPO_PUBLIC_API_URL at build time so the same source ships to staging and
 * production without an edit.
 */
function resolveBaseUrl(): string {
  const fromEnv = process.env['EXPO_PUBLIC_API_URL'];
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const fromConfig = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
  return (fromConfig ?? 'http://localhost:8787').replace(/\/$/, '');
}

let cached: BuySmartClient | null = null;

/**
 * The client, with the install's watchlist id attached.
 *
 * Async because the id lives in AsyncStorage. Built once and reused, so a
 * screen re-render never re-reads storage.
 */
export async function getClient(): Promise<BuySmartClient> {
  if (cached) return cached;

  let userId: string;
  try {
    const stored = await AsyncStorage.getItem(USER_ID_KEY);
    if (stored && /^[A-Za-z0-9_-]{8,64}$/.test(stored)) {
      userId = stored;
    } else {
      userId = generateUserId();
      await AsyncStorage.setItem(USER_ID_KEY, userId);
    }
  } catch {
    // Storage failure costs the watchlist, not the app.
    userId = generateUserId();
  }

  cached = new BuySmartClient({ baseUrl: resolveBaseUrl(), userId, timeoutMs: 25_000 });
  return cached;
}
