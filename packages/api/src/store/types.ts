import type { Money, PricePoint, ProductRef } from '@buy-smart/core';

export interface PriceAlert {
  readonly id: string;
  /** Opaque client-generated id. No accounts needed to watch a price. */
  readonly userId: string;
  readonly ref: ProductRef;
  readonly refKey: string;
  readonly productTitle: string;
  /** Notify when the landed price drops to or below this. */
  readonly targetPrice: Money;
  readonly createdAt: number;
  readonly lastNotifiedAt?: number;
  readonly lastSeenPrice?: Money;
}

export type DevicePlatform = 'ios' | 'android' | 'web';

export interface DeviceToken {
  /** Expo push token. Opaque, revocable, and useless without our credentials. */
  readonly token: string;
  readonly userId: string;
  readonly platform: DevicePlatform;
  readonly registeredAt: number;
  readonly lastSeenAt: number;
}

export interface ClickRecord {
  readonly clickId: string;
  readonly refKey: string;
  readonly targetUrl: string;
  readonly network: string;
  readonly createdAt: number;
  readonly sourceRefKey?: string;
  /** Which surface the click came from, for attribution reporting. */
  readonly surface?: string;
}

/**
 * Persistence boundary.
 *
 * Kept narrow and synchronous-friendly so the in-memory implementation is a
 * real implementation rather than a stub: it is what tests and a fresh
 * `npm run dev` use, so it has to behave identically to the SQLite one.
 */
export interface Store {
  recordPrice(ref: ProductRef, point: PricePoint): void;
  priceHistory(refKey: string, sinceMs?: number): PricePoint[];

  createAlert(alert: PriceAlert): PriceAlert;
  listAlerts(userId: string): PriceAlert[];
  deleteAlert(id: string, userId: string): boolean;
  /** Alerts whose target is at or above the latest observed price. */
  dueAlerts(now: number): PriceAlert[];
  /** Every distinct product under watch, for the refresh sweep. */
  watchedRefs(): ProductRef[];
  markAlertNotified(id: string, at: number, price: Money): void;

  /** Upsert by token: reinstalling issues a new token, re-opening reuses one. */
  registerDevice(device: DeviceToken): void;
  devicesFor(userId: string): DeviceToken[];
  /** Drop a token the push service told us is permanently invalid. */
  removeDevice(token: string): void;

  /**
   * Erase everything tied to one install id.
   *
   * Required by both app stores: a user must be able to delete their data
   * without an account to log into. Price observations are not touched — they
   * are facts about products, not about people, and are not keyed to anyone.
   */
  deleteUserData(userId: string): { alerts: number; devices: number };

  recordClick(click: ClickRecord): void;
  resolveClick(clickId: string): ClickRecord | null;

  /**
   * Drop data nobody needs any more.
   *
   * Click records are useful for attribution reconciliation for a few months,
   * not forever, and a price series only needs enough points to draw a trend.
   * Without this both tables grow without bound for the life of the deployment.
   */
  pruneOldData(now: number, options?: { clickRetentionDays?: number; maxPointsPerProduct?: number }): {
    clicks: number;
    pricePoints: number;
  };

  close(): void;
}
