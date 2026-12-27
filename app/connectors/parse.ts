/**
 * Pure functions that turn each provider's API response into MetricRows.
 * No network or database here, so every one is unit-tested with fixtures.
 */
import type { DateRange, ISODate, MetricRow } from "../features/dashboard/types";

/* ---------- Shared ---------- */

/** Calendar date of an instant in a given IANA time zone, as YYYY-MM-DD. */
export function localDate(iso: string, timeZone: string | null): ISODate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
  return parts; // en-CA formats as YYYY-MM-DD
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? "0"));
  return Number.isFinite(n) ? n : 0;
};

const inRange = (date: ISODate, range: DateRange) =>
  date >= range.start && date <= range.end;

/* ---------- Shopify ---------- */

export interface ShopifyOrderNode {
  createdAt: string;
  test: boolean;
  cancelledAt: string | null;
  currentSubtotalPriceSet: { shopMoney: { amount: string } };
  lineItems: {
    nodes: Array<{
      title: string;
      currentQuantity: number;
      discountedTotalSet: { shopMoney: { amount: string } };
    }>;
  };
}

/**
 * Revenue = current subtotal (after discounts and edits/refunds, before
 * shipping and tax). Cancelled orders are excluded; test orders only on request.
 */
export function aggregateShopifyOrders(
  orders: ShopifyOrderNode[],
  timeZone: string | null,
  range: DateRange,
  includeTestOrders = false,
): MetricRow[] {
  const totals = new Map<string, number>();
  const add = (date: string, metric: string, dim: string, value: number) => {
    const key = `${date}|${metric}|${dim}`;
    totals.set(key, (totals.get(key) ?? 0) + value);
  };

  for (const order of orders) {
    if (order.cancelledAt) continue;
    if (order.test && !includeTestOrders) continue;
    const date = localDate(order.createdAt, timeZone);
    if (!inRange(date, range)) continue;
    add(date, "orders", "", 1);
    add(date, "revenue", "", num(order.currentSubtotalPriceSet.shopMoney.amount));
    for (const item of order.lineItems.nodes) {
      if (item.currentQuantity <= 0) continue;
      add(date, "product_revenue", item.title, num(item.discountedTotalSet.shopMoney.amount));
      add(date, "product_units", item.title, item.currentQuantity);
    }
  }

  return [...totals.entries()].map(([key, value]) => {
    const [date, metric, ...rest] = key.split("|");
    const dim = rest.join("|"); // product names can contain "|"
    return {
      date,
      source: "shopify",
      metric: metric as MetricRow["metric"],
      value: Math.round(value * 100) / 100,
      ...(dim ? { dim } : {}),
    };
  });
}

/* ---------- GA4 Data API (runReport) ---------- */

export interface Ga4Report {
  rows?: Array<{
    dimensionValues: Array<{ value: string }>;
    metricValues: Array<{ value: string }>;
  }>;
}

/** Report with dimensions [date, sessionDefaultChannelGroup] and metric [sessions]. */
export function parseGa4Sessions(report: Ga4Report): MetricRow[] {
  const rows: MetricRow[] = [];
  const totals = new Map<string, number>();
  for (const row of report.rows ?? []) {
    const raw = row.dimensionValues[0]?.value ?? "";
    const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    const channel = row.dimensionValues[1]?.value || "Unassigned";
    const sessions = num(row.metricValues[0]?.value);
    rows.push({ date, source: "ga4", metric: "channel_sessions", value: sessions, dim: channel });
    totals.set(date, (totals.get(date) ?? 0) + sessions);
  }
  for (const [date, value] of totals) {
    rows.push({ date, source: "ga4", metric: "sessions", value });
  }
  return rows;
}

/* ---------- Google Ads API (searchStream) ---------- */

export type AdsStreamResponse = Array<{
  results?: Array<{
    segments?: { date?: string };
    metrics?: {
      costMicros?: string | number;
      impressions?: string | number;
      clicks?: string | number;
      conversions?: string | number;
      conversionsValue?: string | number;
    };
  }>;
}>;

export function parseGoogleAdsStream(batches: AdsStreamResponse): MetricRow[] {
  const byDate = new Map<string, Record<string, number>>();
  for (const batch of batches) {
    for (const r of batch.results ?? []) {
      const date = r.segments?.date;
      if (!date) continue;
      const t = byDate.get(date) ?? {
        spend: 0,
        impressions: 0,
        clicks: 0,
        platform_purchases: 0,
        platform_revenue: 0,
      };
      t.spend += num(r.metrics?.costMicros) / 1_000_000;
      t.impressions += num(r.metrics?.impressions);
      t.clicks += num(r.metrics?.clicks);
      t.platform_purchases += num(r.metrics?.conversions);
      t.platform_revenue += num(r.metrics?.conversionsValue);
      byDate.set(date, t);
    }
  }
  return toAdRows(byDate, "google_ads");
}

/* ---------- Meta Marketing API (insights) ---------- */

export interface MetaInsightRow {
  date_start: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  actions?: Array<{ action_type: string; value: string }>;
  action_values?: Array<{ action_type: string; value: string }>;
}

/** Prefer omni_purchase (all surfaces), fall back to the website pixel purchase. */
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];

function purchaseValue(list: MetaInsightRow["actions"]): number {
  if (!list) return 0;
  for (const type of PURCHASE_TYPES) {
    const hit = list.find((a) => a.action_type === type);
    if (hit) return num(hit.value);
  }
  return 0;
}

export function parseMetaInsights(rows: MetaInsightRow[]): MetricRow[] {
  const byDate = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const t = byDate.get(row.date_start) ?? {
      spend: 0,
      impressions: 0,
      clicks: 0,
      platform_purchases: 0,
      platform_revenue: 0,
    };
    t.spend += num(row.spend);
    t.impressions += num(row.impressions);
    t.clicks += num(row.clicks);
    t.platform_purchases += purchaseValue(row.actions);
    t.platform_revenue += purchaseValue(row.action_values);
    byDate.set(row.date_start, t);
  }
  return toAdRows(byDate, "meta");
}

function toAdRows(
  byDate: Map<string, Record<string, number>>,
  source: "meta" | "google_ads",
): MetricRow[] {
  const rows: MetricRow[] = [];
  for (const [date, t] of byDate) {
    for (const [metric, value] of Object.entries(t)) {
      rows.push({
        date,
        source,
        metric: metric as MetricRow["metric"],
        value: Math.round(value * 100) / 100,
      });
    }
  }
  return rows;
}
