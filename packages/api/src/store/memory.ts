import type { Money, PricePoint, ProductRef } from '@buy-smart/core';
import { refKey as toRefKey } from '@buy-smart/core';
import type { ClickRecord, DeviceToken, PriceAlert, Store } from './types.ts';

/** In-memory store. Used by tests and by a credential-free `npm run dev`. */
export class MemoryStore implements Store {
  private readonly prices = new Map<string, PricePoint[]>();
  private readonly alerts = new Map<string, PriceAlert>();
  private readonly clicks = new Map<string, ClickRecord>();
  private readonly devices = new Map<string, DeviceToken>();
  /** Cap per product so a long-running dev server cannot grow without bound. */
  private readonly maxPointsPerProduct = 500;

  recordPrice(ref: ProductRef, point: PricePoint): void {
    const key = toRefKey(ref);
    const series = this.prices.get(key) ?? [];
    const last = series[series.length - 1];
    // Collapse consecutive identical observations: a series of 200 identical
    // points says nothing a single point with a timestamp does not.
    if (last && last.price.minor === point.price.minor && last.inStock === point.inStock) return;
    series.push(point);
    if (series.length > this.maxPointsPerProduct) series.shift();
    this.prices.set(key, series);
  }

  priceHistory(key: string, sinceMs?: number): PricePoint[] {
    const series = this.prices.get(key) ?? [];
    return sinceMs === undefined ? [...series] : series.filter((p) => p.at >= sinceMs);
  }

  createAlert(alert: PriceAlert): PriceAlert {
    this.alerts.set(alert.id, alert);
    return alert;
  }

  listAlerts(userId: string): PriceAlert[] {
    return [...this.alerts.values()]
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  deleteAlert(id: string, userId: string): boolean {
    const alert = this.alerts.get(id);
    if (!alert || alert.userId !== userId) return false;
    return this.alerts.delete(id);
  }

  dueAlerts(now: number): PriceAlert[] {
    const DAY = 86_400_000;
    return [...this.alerts.values()].filter((alert) => {
      const series = this.prices.get(alert.refKey);
      const latest = series?.[series.length - 1];
      if (!latest || !latest.inStock) return false;
      if (latest.price.minor > alert.targetPrice.minor) return false;
      // At most one notification per day per alert, so a price hovering at the
      // threshold cannot turn into a notification storm.
      return alert.lastNotifiedAt === undefined || now - alert.lastNotifiedAt > DAY;
    });
  }

  watchedRefs(): ProductRef[] {
    const byKey = new Map<string, ProductRef>();
    for (const alert of this.alerts.values()) byKey.set(alert.refKey, alert.ref);
    return [...byKey.values()];
  }

  markAlertNotified(id: string, at: number, price: Money): void {
    const alert = this.alerts.get(id);
    if (alert) this.alerts.set(id, { ...alert, lastNotifiedAt: at, lastSeenPrice: price });
  }

  registerDevice(device: DeviceToken): void {
    this.devices.set(device.token, device);
  }

  devicesFor(userId: string): DeviceToken[] {
    return [...this.devices.values()].filter((d) => d.userId === userId);
  }

  removeDevice(token: string): void {
    this.devices.delete(token);
  }

  deleteUserData(userId: string): { alerts: number; devices: number } {
    let alerts = 0;
    for (const [id, alert] of this.alerts) {
      if (alert.userId === userId) { this.alerts.delete(id); alerts += 1; }
    }
    let devices = 0;
    for (const [token, device] of this.devices) {
      if (device.userId === userId) { this.devices.delete(token); devices += 1; }
    }
    return { alerts, devices };
  }

  recordClick(click: ClickRecord): void {
    this.clicks.set(click.clickId, click);
  }

  resolveClick(clickId: string): ClickRecord | null {
    return this.clicks.get(clickId) ?? null;
  }

  pruneOldData(
    now: number,
    options: { clickRetentionDays?: number; maxPointsPerProduct?: number } = {},
  ): { clicks: number; pricePoints: number } {
    const cutoff = now - (options.clickRetentionDays ?? 180) * 86_400_000;
    let clicks = 0;
    for (const [id, click] of this.clicks) {
      if (click.createdAt < cutoff) { this.clicks.delete(id); clicks += 1; }
    }

    const cap = options.maxPointsPerProduct ?? this.maxPointsPerProduct;
    let pricePoints = 0;
    for (const [key, series] of this.prices) {
      if (series.length > cap) {
        pricePoints += series.length - cap;
        // Keep the most recent: a trend needs the recent shape, not the origin.
        this.prices.set(key, series.slice(-cap));
      }
    }
    return { clicks, pricePoints };
  }

  close(): void {
    this.prices.clear();
    this.alerts.clear();
    this.clicks.clear();
    this.devices.clear();
  }
}
