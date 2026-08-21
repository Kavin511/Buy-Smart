import type { CurrencyCode, Money } from '../types.ts';

const MINOR_DIGITS: Record<CurrencyCode, number> = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
};

export function money(minor: number, currency: CurrencyCode): Money {
  if (!Number.isFinite(minor)) throw new TypeError(`money(): non-finite amount ${minor}`);
  return { minor: Math.round(minor), currency };
}

export function zero(currency: CurrencyCode): Money {
  return { minor: 0, currency };
}

/** Build Money from a major-unit number, e.g. `fromMajor(1499.5, 'INR')`. */
export function fromMajor(major: number, currency: CurrencyCode): Money {
  const digits = MINOR_DIGITS[currency] ?? 2;
  return money(major * 10 ** digits, currency);
}

export function toMajor(m: Money): number {
  const digits = MINOR_DIGITS[m.currency] ?? 2;
  return m.minor / 10 ** digits;
}

function assertSame(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSame(a, b);
  return money(a.minor + b.minor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSame(a, b);
  return money(a.minor - b.minor, a.currency);
}

/** Difference clamped at zero — used for "you save" figures, which are never negative. */
export function subtractFloor(a: Money, b: Money): Money {
  assertSame(a, b);
  return money(Math.max(0, a.minor - b.minor), a.currency);
}

export function compare(a: Money, b: Money): number {
  assertSame(a, b);
  return a.minor - b.minor;
}

export function min(a: Money, b: Money): Money {
  return compare(a, b) <= 0 ? a : b;
}

export function max(a: Money, b: Money): Money {
  return compare(a, b) >= 0 ? a : b;
}

export function isZero(m: Money): boolean {
  return m.minor === 0;
}

/** Percentage of `part` relative to `whole`, rounded to one decimal place. */
export function percentOf(part: Money, whole: Money): number {
  assertSame(part, whole);
  if (whole.minor === 0) return 0;
  return Math.round((part.minor / whole.minor) * 1000) / 10;
}

export function sum(values: readonly Money[], currency: CurrencyCode): Money {
  return values.reduce((acc, v) => add(acc, v), zero(currency));
}

export function averageOf(values: readonly Money[], currency: CurrencyCode): Money {
  if (values.length === 0) return zero(currency);
  return money(sum(values, currency).minor / values.length, currency);
}

const SYMBOLS: Record<CurrencyCode, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'AED ',
};

/**
 * Locale-aware display string. INR uses Indian digit grouping (1,23,456),
 * which `Intl` gets right for the `en-IN` locale.
 */
export function formatMoney(m: Money, opts: { showDecimals?: boolean } = {}): string {
  const locale = m.currency === 'INR' ? 'en-IN' : 'en-US';
  const digits = opts.showDecimals ? 2 : 0;
  const body = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(toMajor(m));
  return `${SYMBOLS[m.currency] ?? ''}${body}`;
}

/**
 * Parse a price out of marketplace text: `"₹1,49,900"`, `"Rs. 1499.00"`,
 * `"MRP: ₹2,999"`. Returns null when no number is present.
 *
 * We accept `,` only as a group separator and `.` only as a decimal point with
 * one or two trailing digits, which is how every Indian marketplace writes
 * paise. Anything else is rejected rather than guessed at.
 */
export function parseMoney(text: string, currency: CurrencyCode): Money | null {
  if (!text) return null;
  const cleaned = text.replace(/\s/g, '');
  const match = /(\d[\d,]*)(\.\d{1,2})?(?!\d)/.exec(cleaned);
  if (!match) return null;
  const whole = (match[1] ?? '').replace(/,/g, '');
  if (whole === '') return null;
  const major = Number.parseFloat(`${whole}${match[2] ?? ''}`);
  if (!Number.isFinite(major)) return null;
  return fromMajor(major, currency);
}
