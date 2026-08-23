import { DatabaseSync } from 'node:sqlite';
import type { CurrencyCode, Money, PricePoint, ProductRef } from '@buy-smart/core';
import { money, refKey as toRefKey } from '@buy-smart/core';
import type { ClickRecord, DevicePlatform, DeviceToken, PriceAlert, Store } from './types.ts';

/**
 * SQLite-backed store using Node's built-in `node:sqlite`.
 *
 * Chosen over `better-sqlite3` deliberately: no native compilation step, no
 * install-time toolchain, and the whole backend stays dependency-free. Price
 * history is the one thing here that genuinely must survive a restart — it is
 * accumulated over weeks and cannot be re-derived.
 */
export class SqliteStore implements Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS price_points (
        ref_key     TEXT    NOT NULL,
        marketplace TEXT    NOT NULL,
        product_id  TEXT    NOT NULL,
        variant_id  TEXT,
        url         TEXT    NOT NULL,
        observed_at INTEGER NOT NULL,
        minor       INTEGER NOT NULL,
        currency    TEXT    NOT NULL,
        in_stock    INTEGER NOT NULL,
        PRIMARY KEY (ref_key, observed_at)
      );
      CREATE INDEX IF NOT EXISTS idx_price_points_ref_time
        ON price_points (ref_key, observed_at DESC);

      CREATE TABLE IF NOT EXISTS alerts (
        id                TEXT PRIMARY KEY,
        user_id           TEXT    NOT NULL,
        ref_key           TEXT    NOT NULL,
        marketplace       TEXT    NOT NULL,
        product_id        TEXT    NOT NULL,
        variant_id        TEXT,
        url               TEXT    NOT NULL,
        product_title     TEXT    NOT NULL,
        target_minor      INTEGER NOT NULL,
        currency          TEXT    NOT NULL,
        created_at        INTEGER NOT NULL,
        last_notified_at  INTEGER,
        last_seen_minor   INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_alerts_ref  ON alerts (ref_key);

      CREATE TABLE IF NOT EXISTS clicks (
        click_id       TEXT PRIMARY KEY,
        ref_key        TEXT    NOT NULL,
        target_url     TEXT    NOT NULL,
        network        TEXT    NOT NULL,
        created_at     INTEGER NOT NULL,
        source_ref_key TEXT,
        surface        TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_clicks_created ON clicks (created_at DESC);

      CREATE TABLE IF NOT EXISTS devices (
        token         TEXT PRIMARY KEY,
        user_id       TEXT    NOT NULL,
        platform      TEXT    NOT NULL,
        registered_at INTEGER NOT NULL,
        last_seen_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_devices_user ON devices (user_id);
    `);
  }

  recordPrice(ref: ProductRef, point: PricePoint): void {
    const key = toRefKey(ref);
    const latest = this.db
      .prepare('SELECT minor, in_stock FROM price_points WHERE ref_key = ? ORDER BY observed_at DESC LIMIT 1')
      .get(key) as { minor?: number; in_stock?: number } | undefined;

    // Same as the memory store: consecutive identical observations add nothing.
    if (latest && latest.minor === point.price.minor && latest.in_stock === Number(point.inStock)) return;

    this.db
      .prepare(`INSERT OR REPLACE INTO price_points
        (ref_key, marketplace, product_id, variant_id, url, observed_at, minor, currency, in_stock)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(key, ref.marketplace, ref.productId, ref.variantId ?? null, ref.url,
           point.at, point.price.minor, point.price.currency, Number(point.inStock));
  }

  priceHistory(key: string, sinceMs?: number): PricePoint[] {
    const rows = this.db
      .prepare(`SELECT observed_at, minor, currency, in_stock FROM price_points
                WHERE ref_key = ? AND observed_at >= ? ORDER BY observed_at ASC`)
      .all(key, sinceMs ?? 0) as Array<{ observed_at: number; minor: number; currency: string; in_stock: number }>;
    return rows.map((row) => ({
      at: row.observed_at,
      price: money(row.minor, row.currency as CurrencyCode),
      inStock: row.in_stock === 1,
    }));
  }

  createAlert(alert: PriceAlert): PriceAlert {
    this.db
      .prepare(`INSERT INTO alerts
        (id, user_id, ref_key, marketplace, product_id, variant_id, url, product_title,
         target_minor, currency, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(alert.id, alert.userId, alert.refKey, alert.ref.marketplace, alert.ref.productId,
           alert.ref.variantId ?? null, alert.ref.url, alert.productTitle,
           alert.targetPrice.minor, alert.targetPrice.currency, alert.createdAt);
    return alert;
  }

  listAlerts(userId: string): PriceAlert[] {
    const rows = this.db
      .prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as unknown as AlertRow[];
    return rows.map(rowToAlert);
  }

  deleteAlert(id: string, userId: string): boolean {
    const result = this.db.prepare('DELETE FROM alerts WHERE id = ? AND user_id = ?').run(id, userId);
    return Number(result.changes) > 0;
  }

  dueAlerts(now: number): PriceAlert[] {
    const DAY = 86_400_000;
    // Join each alert to the most recent observation for its product.
    const rows = this.db
      .prepare(`
        SELECT a.* FROM alerts a
        JOIN (
          SELECT p.ref_key, p.minor, p.in_stock
          FROM price_points p
          JOIN (SELECT ref_key, MAX(observed_at) AS observed_at FROM price_points GROUP BY ref_key) latest
            ON latest.ref_key = p.ref_key AND latest.observed_at = p.observed_at
        ) cur ON cur.ref_key = a.ref_key
        WHERE cur.in_stock = 1
          AND cur.minor <= a.target_minor
          AND (a.last_notified_at IS NULL OR ? - a.last_notified_at > ?)`)
      .all(now, DAY) as unknown as AlertRow[];
    return rows.map(rowToAlert);
  }

  watchedRefs(): ProductRef[] {
    const rows = this.db
      .prepare('SELECT DISTINCT ref_key, marketplace, product_id, variant_id, url FROM alerts')
      .all() as unknown as Array<{ marketplace: string; product_id: string; variant_id: string | null; url: string }>;
    return rows.map((row) => ({
      marketplace: row.marketplace,
      productId: row.product_id,
      url: row.url,
      ...(row.variant_id ? { variantId: row.variant_id } : {}),
    }));
  }

  markAlertNotified(id: string, at: number, price: Money): void {
    this.db
      .prepare('UPDATE alerts SET last_notified_at = ?, last_seen_minor = ? WHERE id = ?')
      .run(at, price.minor, id);
  }

  registerDevice(device: DeviceToken): void {
    // Keep the original registration date but refresh last_seen_at, so a stale
    // token can be aged out later without losing when it first appeared.
    this.db
      .prepare(`INSERT INTO devices (token, user_id, platform, registered_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id,
                                                platform = excluded.platform,
                                                last_seen_at = excluded.last_seen_at`)
      .run(device.token, device.userId, device.platform, device.registeredAt, device.lastSeenAt);
  }

  devicesFor(userId: string): DeviceToken[] {
    const rows = this.db
      .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(userId) as unknown as Array<{
        token: string; user_id: string; platform: string; registered_at: number; last_seen_at: number;
      }>;
    return rows.map((row) => ({
      token: row.token,
      userId: row.user_id,
      platform: row.platform as DevicePlatform,
      registeredAt: row.registered_at,
      lastSeenAt: row.last_seen_at,
    }));
  }

  removeDevice(token: string): void {
    this.db.prepare('DELETE FROM devices WHERE token = ?').run(token);
  }

  deleteUserData(userId: string): { alerts: number; devices: number } {
    const alerts = Number(this.db.prepare('DELETE FROM alerts WHERE user_id = ?').run(userId).changes);
    const devices = Number(this.db.prepare('DELETE FROM devices WHERE user_id = ?').run(userId).changes);
    return { alerts, devices };
  }

  recordClick(click: ClickRecord): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO clicks
        (click_id, ref_key, target_url, network, created_at, source_ref_key, surface)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(click.clickId, click.refKey, click.targetUrl, click.network,
           click.createdAt, click.sourceRefKey ?? null, click.surface ?? null);
  }

  resolveClick(clickId: string): ClickRecord | null {
    const row = this.db.prepare('SELECT * FROM clicks WHERE click_id = ?').get(clickId) as
      | { click_id: string; ref_key: string; target_url: string; network: string; created_at: number; source_ref_key: string | null; surface: string | null }
      | undefined;
    if (!row) return null;
    return {
      clickId: row.click_id,
      refKey: row.ref_key,
      targetUrl: row.target_url,
      network: row.network,
      createdAt: row.created_at,
      ...(row.source_ref_key ? { sourceRefKey: row.source_ref_key } : {}),
      ...(row.surface ? { surface: row.surface } : {}),
    };
  }

  pruneOldData(
    now: number,
    options: { clickRetentionDays?: number; maxPointsPerProduct?: number } = {},
  ): { clicks: number; pricePoints: number } {
    const cutoff = now - (options.clickRetentionDays ?? 180) * 86_400_000;
    const clicks = Number(
      this.db.prepare('DELETE FROM clicks WHERE created_at < ?').run(cutoff).changes,
    );

    // Keep the newest N observations per product. `rowid` is not usable here
    // because the primary key is (ref_key, observed_at), so rank by timestamp.
    const cap = options.maxPointsPerProduct ?? 1000;
    const pricePoints = Number(
      this.db
        .prepare(`DELETE FROM price_points WHERE (ref_key, observed_at) IN (
                    SELECT ref_key, observed_at FROM (
                      SELECT ref_key, observed_at,
                             ROW_NUMBER() OVER (PARTITION BY ref_key ORDER BY observed_at DESC) AS rn
                      FROM price_points
                    ) WHERE rn > ?
                  )`)
        .run(cap).changes,
    );

    if (clicks > 0 || pricePoints > 0) this.db.exec('PRAGMA incremental_vacuum');
    return { clicks, pricePoints };
  }

  close(): void {
    this.db.close();
  }
}

interface AlertRow {
  id: string; user_id: string; ref_key: string; marketplace: string; product_id: string;
  variant_id: string | null; url: string; product_title: string; target_minor: number;
  currency: string; created_at: number; last_notified_at: number | null; last_seen_minor: number | null;
}

function rowToAlert(row: AlertRow): PriceAlert {
  const currency = row.currency as CurrencyCode;
  return {
    id: row.id,
    userId: row.user_id,
    refKey: row.ref_key,
    ref: {
      marketplace: row.marketplace,
      productId: row.product_id,
      url: row.url,
      ...(row.variant_id ? { variantId: row.variant_id } : {}),
    },
    productTitle: row.product_title,
    targetPrice: money(row.target_minor, currency),
    createdAt: row.created_at,
    ...(row.last_notified_at ? { lastNotifiedAt: row.last_notified_at } : {}),
    ...(row.last_seen_minor !== null ? { lastSeenPrice: money(row.last_seen_minor, currency) } : {}),
  };
}
