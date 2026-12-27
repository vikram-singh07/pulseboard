/**
 * Shared types for the dashboard.
 *
 * Every connector (sample or real) produces `MetricRow`s: one number for one
 * metric, one source and one day, optionally split by a dimension such as a
 * traffic channel or a product. The dashboard never talks to an API directly;
 * it only reads rows, so a real connector can replace the sample one without
 * touching any widget.
 */

export type SourceId = "shopify" | "meta" | "google_ads" | "ga4";

export const AD_SOURCES: SourceId[] = ["meta", "google_ads"];
export const ALL_SOURCES: SourceId[] = ["shopify", "ga4", "meta", "google_ads"];

export const SOURCE_LABELS: Record<SourceId, string> = {
  shopify: "Shopify",
  ga4: "Google Analytics 4",
  meta: "Meta Ads",
  google_ads: "Google Ads",
};

export type MetricKey =
  // Shopify
  | "revenue"
  | "orders"
  | "new_customers"
  | "product_revenue"
  | "product_units"
  // GA4
  | "sessions"
  | "channel_sessions"
  // Ad platforms
  | "spend"
  | "impressions"
  | "clicks"
  | "platform_purchases"
  | "platform_revenue";

/** ISO calendar date, `YYYY-MM-DD`, in the store's time zone. */
export type ISODate = string;

export interface MetricRow {
  date: ISODate;
  source: SourceId;
  metric: MetricKey;
  value: number;
  /** Optional split, e.g. a channel name or product title. */
  dim?: string;
}

export interface DateRange {
  start: ISODate;
  end: ISODate;
}

export interface SourceStatus {
  id: SourceId;
  label: string;
  connected: boolean;
  isSample: boolean;
  lastSyncedAt: string | null;
}

/**
 * The contract every connector implements. Real connectors will sync into the
 * database on a schedule; `fetchRows` then reads stored rows for the range.
 */
export interface DataSource {
  id: SourceId;
  label: string;
  status(): Promise<SourceStatus>;
  fetchRows(range: DateRange): Promise<MetricRow[]>;
  /** Metrics this source can't provide yet, with the reason shown on widgets. */
  missingMetrics?: Partial<Record<MetricKey, string>>;
}
