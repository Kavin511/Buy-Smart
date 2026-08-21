/**
 * The wire contract.
 *
 * This package owns these shapes and the API implements them, rather than the
 * other way round. Three clients consume this contract — web, extension and
 * React Native — and if the types lived in the server package they would each
 * end up with their own hand-copied drifting version.
 */

export interface MoneyDto {
  readonly minor: number;
  readonly currency: string;
  /** Pre-formatted for display. Clients never re-implement currency formatting. */
  readonly display: string;
}

export interface OfferDto {
  readonly marketplace: string;
  readonly marketplaceName: string;
  readonly productId: string;
  readonly url: string;
  readonly title: string;
  readonly brand?: string;
  readonly imageUrl?: string;
  readonly price: MoneyDto;
  readonly listPrice?: MoneyDto;
  readonly discountPercent?: number;
  readonly inStock: boolean;
  readonly deliveryFee?: MoneyDto;
  readonly rating?: number;
  readonly ratingCount?: number;
  readonly seller?: string;
  readonly fetchedAt: number;
}

export type MatchVerdictDto = 'exact' | 'likely' | 'variant' | 'different';

export interface MatchDto {
  readonly offer: OfferDto;
  readonly verdict: MatchVerdictDto;
  readonly confidence: number;
  readonly reasons: readonly string[];
  readonly landedPrice: MoneyDto;
  readonly cheaper: boolean;
  readonly delta: MoneyDto;
  readonly buyUrl: string;
  readonly monetised: boolean;
}

export interface PriceStatsDto {
  readonly current: MoneyDto;
  readonly min: MoneyDto;
  readonly max: MoneyDto;
  readonly average: MoneyDto;
  readonly isAllTimeLow: boolean;
  readonly windowDays: number;
  readonly sampleCount: number;
  readonly verdict: { readonly label: string; readonly tone: 'good' | 'neutral' | 'bad' };
}

export interface ComparisonDto {
  readonly source: OfferDto;
  readonly matches: readonly MatchDto[];
  readonly best?: MatchDto;
  readonly savings: MoneyDto;
  readonly savingsPercent: number;
  readonly priceHistory?: PriceStatsDto;
  readonly generatedAt: number;
  readonly incompleteMarketplaces: readonly string[];
  readonly dataSource: string;
  readonly disclosure: string;
  readonly cached: boolean;
}

export interface AlertDto {
  readonly id: string;
  readonly refKey: string;
  readonly marketplace: string;
  readonly productTitle: string;
  readonly url: string;
  readonly targetPrice: MoneyDto;
  readonly createdAt: number;
  readonly lastNotifiedAt?: number;
  readonly lastSeenPrice?: MoneyDto;
}

export interface PricePointDto {
  readonly at: number;
  readonly price: MoneyDto;
  readonly inStock: boolean;
}

export interface HistoryDto {
  readonly refKey: string;
  readonly windowDays: number;
  readonly points: readonly PricePointDto[];
  readonly stats?: {
    readonly isAllTimeLow: boolean;
    readonly min: MoneyDto;
    readonly max: MoneyDto;
    readonly average: MoneyDto;
  };
}

export interface MarketplaceDto {
  readonly id: string;
  readonly name: string;
  readonly hosts: readonly string[];
  readonly currency: string;
  readonly categories: readonly string[];
}

export interface ResolveDto {
  readonly offer: OfferDto;
  readonly refKey: string;
}

export type DevicePlatform = 'ios' | 'android' | 'web';

export interface DeviceRegistrationDto {
  readonly registered: boolean;
  /** False when the server has no push credentials configured. */
  readonly deliveryEnabled: boolean;
}

export type ApiErrorCode =
  | 'bad_request'
  | 'invalid_url'
  | 'unsupported_marketplace'
  | 'not_a_product_page'
  | 'product_not_found'
  | 'rate_limited'
  | 'not_found'
  | 'method_not_allowed'
  | 'internal_error'
  | 'network_error'
  | 'timeout';

export interface ApiErrorBody {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    readonly hostname?: string;
    readonly requestId?: string;
  };
}
