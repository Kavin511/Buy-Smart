import type { Logger } from './log.ts';
import type { DeviceToken } from './store/types.ts';

/**
 * Push delivery via Expo's push service.
 *
 * Expo is the right choice here specifically because it fronts both FCM and
 * APNs: one integration, one token format, and the per-platform credentials
 * live in the Expo project rather than in this service. Without credentials
 * configured, delivery degrades to logging rather than failing — the same
 * pattern the affiliate links use, so a deployment is never broken by a
 * missing optional integration.
 */

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Opened straight to this product. */
  readonly url: string;
}

export interface PushResult {
  readonly sent: number;
  readonly failed: number;
  /** Tokens the service says are permanently dead and should be dropped. */
  readonly invalidTokens: readonly string[];
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface PushSender {
  readonly enabled: boolean;
  send(devices: readonly DeviceToken[], message: PushMessage): Promise<PushResult>;
}

/** Used when no credentials are configured: records intent, delivers nothing. */
export function createDisabledSender(logger: Logger): PushSender {
  return {
    enabled: false,
    async send(devices, message) {
      logger.info('push_skipped', {
        reason: 'no push credentials configured',
        devices: devices.length,
        title: message.title,
      });
      return { sent: 0, failed: 0, invalidTokens: [] };
    },
  };
}

export interface ExpoPushOptions {
  /** Expo access token. Required for production sends. */
  readonly accessToken?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly logger: Logger;
}

export function createExpoPushSender(options: ExpoPushOptions): PushSender {
  const { accessToken, logger } = options;
  if (!accessToken) return createDisabledSender(logger);
  const doFetch = options.fetch ?? globalThis.fetch;

  return {
    enabled: true,
    async send(devices, message): Promise<PushResult> {
      // Expo tokens only; an FCM/APNs token sent here would be rejected, and a
      // web token has no push route in this build.
      const targets = devices.filter((d) => d.platform !== 'web' && d.token.startsWith('ExponentPushToken'));
      if (targets.length === 0) return { sent: 0, failed: 0, invalidTokens: [] };

      const invalidTokens: string[] = [];
      let sent = 0;
      let failed = 0;

      // Expo accepts at most 100 messages per request.
      for (let offset = 0; offset < targets.length; offset += 100) {
        const batch = targets.slice(offset, offset + 100);
        const payload = batch.map((device) => ({
          to: device.token,
          title: message.title,
          body: message.body,
          data: { url: message.url },
          sound: 'default',
          priority: 'high',
          channelId: 'price-drops',
        }));

        try {
          const response = await doFetch(EXPO_PUSH_URL, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
              authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
          });

          if (!response.ok) {
            failed += batch.length;
            logger.warn('push_request_failed', { status: response.status, batch: batch.length });
            continue;
          }

          const body = (await response.json()) as { data?: ExpoTicket[] };
          for (const [index, ticket] of (body.data ?? []).entries()) {
            if (ticket.status === 'ok') {
              sent += 1;
              continue;
            }
            failed += 1;
            // DeviceNotRegistered is terminal: the app was uninstalled or the
            // token rotated. Keeping it means retrying forever.
            if (ticket.details?.error === 'DeviceNotRegistered') {
              const token = batch[index]?.token;
              if (token) invalidTokens.push(token);
            } else {
              logger.warn('push_ticket_error', { error: ticket.details?.error, message: ticket.message });
            }
          }
        } catch (error) {
          failed += batch.length;
          logger.warn('push_send_threw', { error: String(error), batch: batch.length });
        }
      }

      logger.info('push_sent', { sent, failed, dropped: invalidTokens.length });
      return { sent, failed, invalidTokens };
    },
  };
}
