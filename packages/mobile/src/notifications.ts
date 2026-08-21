import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { getClient } from './api.ts';

/**
 * Push registration for price-drop alerts.
 *
 * Every step here can legitimately fail — a simulator has no push support, the
 * user can decline, the build may have no EAS project id — so this reports what
 * actually happened rather than throwing. The UI uses that to avoid promising a
 * notification that can never arrive, which is the whole point: an alert the
 * user believes in and never receives is worse than an alert we admit we cannot
 * send.
 */

export type PushStatus =
  /** Registered and the server can deliver. */
  | { readonly kind: 'ready' }
  /** The user said no. Recoverable only in system settings. */
  | { readonly kind: 'denied' }
  /** Registered here, but the server has no push credentials configured. */
  | { readonly kind: 'no_delivery' }
  /** Physical device required, or this build has no push project configured. */
  | { readonly kind: 'unsupported'; readonly reason: string };

/** Foreground behaviour: a price drop is worth interrupting for. */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  // Android 8+ requires a channel before any notification can be shown, and
  // the channel's importance is fixed at creation — set it correctly up front.
  await Notifications.setNotificationChannelAsync('price-drops', {
    name: 'Price drops',
    description: 'Alerts when a product on your watchlist falls below your target price.',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 250],
    lightColor: '#2f5bd7',
  });
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/**
 * Ask for permission and register this install's push token.
 *
 * Only ever called from an explicit user action (tapping "Watch this price"),
 * never on launch: a permission prompt on first open with no context attached
 * is the fastest way to a permanent "Don't allow".
 */
export async function registerForPush(): Promise<PushStatus> {
  if (!Device.isDevice) {
    return { kind: 'unsupported', reason: 'Push notifications need a physical device.' };
  }

  const id = projectId();
  if (!id) {
    return { kind: 'unsupported', reason: 'This build has no push project configured.' };
  }

  try {
    await ensureAndroidChannel();

    const existing = await Notifications.getPermissionsAsync();
    let granted = existing.granted;
    if (!granted && existing.canAskAgain) {
      granted = (await Notifications.requestPermissionsAsync()).granted;
    }
    if (!granted) return { kind: 'denied' };

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

    const client = await getClient();
    const result = await client.registerDevice(token, platform);
    return result.deliveryEnabled ? { kind: 'ready' } : { kind: 'no_delivery' };
  } catch (error) {
    return { kind: 'unsupported', reason: error instanceof Error ? error.message : 'Registration failed.' };
  }
}

/** Human wording for each outcome, so the watch button never over-promises. */
export function pushStatusMessage(status: PushStatus): string {
  switch (status.kind) {
    case 'ready':
      return "Saved. We'll notify you when it drops.";
    case 'denied':
      return 'Saved to your watchlist. Turn on notifications in Settings to be alerted.';
    case 'no_delivery':
      return 'Saved to your watchlist. Notifications are not switched on for this server yet.';
    default:
      return `Saved to your watchlist. ${status.reason}`;
  }
}

/** Register the tap handler that opens a notification straight to the product. */
export function onNotificationOpened(handler: (url: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as { url?: unknown } | undefined;
    if (typeof data?.url === 'string') handler(data.url);
  });
  return () => subscription.remove();
}
