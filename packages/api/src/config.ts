import type { RegistryMode } from '@buy-smart/providers';

export interface Config {
  readonly port: number;
  readonly host: string;
  readonly mode: RegistryMode;
  readonly allowPageReads: boolean;
  readonly credentials: Readonly<Record<string, string | undefined>>;
  /** Origins allowed to call the API. Extensions send their own scheme. */
  readonly corsOrigins: readonly string[];
  readonly database: string | null;
  readonly cacheTtlMs: number;
  readonly rateLimit: { readonly windowMs: number; readonly max: number };
  readonly compareTimeoutMs: number;
  /** Expo access token for push delivery. Absent means alerts are not delivered. */
  readonly expoAccessToken: string | undefined;
  readonly logLevel: 'debug' | 'info' | 'warn' | 'error';
}

const CREDENTIAL_KEYS = [
  'AMAZON_ASSOCIATES_TAG',
  'AMAZON_PAAPI_ACCESS_KEY',
  'AMAZON_PAAPI_SECRET_KEY',
  'FLIPKART_AFFILIATE_ID',
  'FLIPKART_AFFILIATE_TOKEN',
  'CUELINKS_CID',
  'MYNTRA_AFFILIATE_TEMPLATE',
  'RELIANCE_AFFILIATE_TEMPLATE',
  'TATA_AFFILIATE_TEMPLATE',
  'NYKAA_AFFILIATE_TEMPLATE',
] as const;

function intFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const value = Number(env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const credentials: Record<string, string | undefined> = {};
  for (const key of CREDENTIAL_KEYS) credentials[key] = env[key];

  const mode = (env['PROVIDER_MODE'] ?? 'auto') as RegistryMode;

  return {
    port: intFromEnv(env, 'PORT', 8787),
    host: env['HOST'] ?? '0.0.0.0',
    mode: ['fixture', 'live', 'auto'].includes(mode) ? mode : 'auto',
    // Reading marketplace pages has legal and operational weight, so it is
    // never on by default — see docs/compliance.md.
    allowPageReads: env['ALLOW_PAGE_READS'] === 'true',
    credentials,
    corsOrigins: (env['CORS_ORIGINS'] ?? 'http://localhost:5173,http://localhost:4173')
      .split(',').map((o) => o.trim()).filter(Boolean),
    database: env['DATABASE_PATH'] ?? null,
    cacheTtlMs: intFromEnv(env, 'CACHE_TTL_MS', 10 * 60 * 1000),
    rateLimit: {
      windowMs: intFromEnv(env, 'RATE_LIMIT_WINDOW_MS', 60_000),
      max: intFromEnv(env, 'RATE_LIMIT_MAX', 60),
    },
    compareTimeoutMs: intFromEnv(env, 'COMPARE_TIMEOUT_MS', 12_000),
    expoAccessToken: env['EXPO_ACCESS_TOKEN'] || undefined,
    logLevel: (env['LOG_LEVEL'] ?? 'info') as Config['logLevel'],
  };
}
