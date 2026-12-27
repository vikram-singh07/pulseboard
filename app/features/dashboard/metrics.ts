/**
 * Turns raw metric rows into what the widgets show. All blended formulas live
 * here, in one place, so every widget agrees on the numbers.
 *
 * Ratios (CTR, CPC, ROAS...) are always recomputed from summed totals, never
 * averaged, because averaging ratios across days or sources gives wrong answers.
 */
import type {
  DataSource,
  DateRange,
  MetricKey,
  MetricRow,
  SourceId,
  SourceStatus,
} from "./types";
import { AD_SOURCES, SOURCE_LABELS } from "./types";
import { eachDay, previousPeriod } from "./dates";

export type KpiKey =
  | "revenue"
  | "orders"
  | "aov"
  | "new_customers"
  | "sessions"
  | "conversion_rate"
  | "ad_spend"
  | "blended_roas"
  | "platform_roas"
  | "cac"
  | "cpc"
  | "ctr"
  | "cpm"
  | "cost_per_purchase";

export interface Kpi {
  value: number | null;
  previous: number | null;
  /** Why the value is missing, e.g. a source that isn't selected. */
  unavailable?: string;
}

export interface DailyPoint {
  date: string;
  revenue: number;
  orders: number;
  sessions: number;
  spend: number;
  meta: number;
  google_ads: number;
}

export interface AdSourceBreakdown {
  source: SourceId;
  label: string;
  spend: number;
  impressions: number;
  clicks: number;
  purchases: number;
  platformRevenue: number;
  ctr: number | null;
  cpc: number | null;
  roas: number | null;
  costPerPurchase: number | null;
}

export interface DashboardData {
  range: DateRange;
  previousRange: DateRange;
  selectedSources: SourceId[];
  statuses: SourceStatus[];
  isSample: boolean;
  currency: string;
  kpis: Record<KpiKey, Kpi>;
  daily: DailyPoint[];
  channels: Array<{ name: string; sessions: number; share: number }>;
  products: Array<{ title: string; revenue: number; units: number }>;
  adSources: AdSourceBreakdown[];
  /** Data-quality notes shown above the grid (e.g. currency mismatch). */
  warnings?: string[];
}

/** KPIs that depend on a raw metric a source may not provide yet. */
const KPI_NEEDS_METRIC: Partial<Record<KpiKey, MetricKey>> = {
  new_customers: "new_customers",
  cac: "new_customers",
};

type Totals = Map<string, number>;

function key(source: SourceId, metric: MetricKey) {
  return `${source}:${metric}`;
}

function totalsOf(rows: MetricRow[]): Totals {
  const totals: Totals = new Map();
  for (const row of rows) {
    if (row.dim) continue;
    const k = key(row.source, row.metric);
    totals.set(k, (totals.get(k) ?? 0) + row.value);
  }
  return totals;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

interface Computed {
  revenue: number;
  orders: number;
  newCustomers: number;
  sessions: number;
  spend: number;
  impressions: number;
  clicks: number;
  purchases: number;
  platformRevenue: number;
}

function compute(totals: Totals, sources: SourceId[]): Computed {
  const sum = (metric: MetricKey, from: SourceId[]) =>
    from.reduce((acc, s) => acc + (totals.get(key(s, metric)) ?? 0), 0);
  const ads = sources.filter((s) => AD_SOURCES.includes(s));
  return {
    revenue: sum("revenue", ["shopify"]),
    orders: sum("orders", ["shopify"]),
    newCustomers: sum("new_customers", ["shopify"]),
    sessions: sum("sessions", ["ga4"]),
    spend: sum("spend", ads),
    impressions: sum("impressions", ads),
    clicks: sum("clicks", ads),
    purchases: sum("platform_purchases", ads),
    platformRevenue: sum("platform_revenue", ads),
  };
}

function kpiValues(c: Computed): Record<KpiKey, number | null> {
  return {
    revenue: c.revenue,
    orders: c.orders,
    aov: ratio(c.revenue, c.orders),
    new_customers: c.newCustomers,
    sessions: c.sessions,
    conversion_rate: ratio(c.orders, c.sessions),
    ad_spend: c.spend,
    blended_roas: ratio(c.revenue, c.spend),
    platform_roas: ratio(c.platformRevenue, c.spend),
    cac: ratio(c.spend, c.newCustomers),
    cpc: ratio(c.spend, c.clicks),
    ctr: ratio(c.clicks, c.impressions),
    cpm: c.impressions > 0 ? (c.spend / c.impressions) * 1000 : null,
    cost_per_purchase: ratio(c.spend, c.purchases),
  };
}

/** Which sources each KPI needs; a KPI is hidden with a reason otherwise. */
function missingFor(kpi: KpiKey, sources: SourceId[]): string | undefined {
  const has = (s: SourceId) => sources.includes(s);
  const hasAds = AD_SOURCES.some(has);
  const needs: Record<KpiKey, boolean> = {
    revenue: has("shopify"),
    orders: has("shopify"),
    aov: has("shopify"),
    new_customers: has("shopify"),
    sessions: has("ga4"),
    conversion_rate: has("shopify") && has("ga4"),
    ad_spend: hasAds,
    blended_roas: has("shopify") && hasAds,
    platform_roas: hasAds,
    cac: has("shopify") && hasAds,
    cpc: hasAds,
    ctr: hasAds,
    cpm: hasAds,
    cost_per_purchase: hasAds,
  };
  if (needs[kpi]) return undefined;
  const reasons: Partial<Record<KpiKey, string>> = {
    conversion_rate: "Needs Shopify and GA4",
    blended_roas: "Needs Shopify and an ad source",
    cac: "Needs Shopify and an ad source",
    sessions: "Needs GA4",
  };
  return reasons[kpi] ?? (hasAds ? "Needs Shopify" : "Needs an ad source");
}

export async function buildDashboardData(
  dataSources: DataSource[],
  range: DateRange,
  selectedSources: SourceId[],
  currency = "INR",
): Promise<DashboardData> {
  const active = dataSources.filter((d) => selectedSources.includes(d.id));
  const previousRange = previousPeriod(range);

  const [rowsNow, rowsPrev, statuses] = await Promise.all([
    Promise.all(active.map((d) => d.fetchRows(range))).then((r) => r.flat()),
    Promise.all(active.map((d) => d.fetchRows(previousRange))).then((r) =>
      r.flat(),
    ),
    Promise.all(dataSources.map((d) => d.status())),
  ]);

  const now = kpiValues(compute(totalsOf(rowsNow), selectedSources));
  const prev = kpiValues(compute(totalsOf(rowsPrev), selectedSources));
  const kpis = {} as Record<KpiKey, Kpi>;
  for (const k of Object.keys(now) as KpiKey[]) {
    const needed = KPI_NEEDS_METRIC[k];
    const unavailable =
      missingFor(k, selectedSources) ??
      (needed ? active.map((d) => d.missingMetrics?.[needed]).find(Boolean) : undefined);
    kpis[k] = unavailable
      ? { value: null, previous: null, unavailable }
      : { value: now[k], previous: prev[k] };
  }

  // Daily series
  const byDay = new Map<string, DailyPoint>(
    eachDay(range).map((date) => [
      date,
      { date, revenue: 0, orders: 0, sessions: 0, spend: 0, meta: 0, google_ads: 0 },
    ]),
  );
  for (const row of rowsNow) {
    if (row.dim) continue;
    const point = byDay.get(row.date);
    if (!point) continue;
    if (row.metric === "revenue") point.revenue += row.value;
    if (row.metric === "orders") point.orders += row.value;
    if (row.metric === "sessions") point.sessions += row.value;
    if (row.metric === "spend") {
      point.spend += row.value;
      if (row.source === "meta") point.meta += row.value;
      if (row.source === "google_ads") point.google_ads += row.value;
    }
  }

  // Dimension breakdowns
  const sumByDim = (metric: MetricKey) => {
    const map = new Map<string, number>();
    for (const row of rowsNow) {
      if (row.metric !== metric || !row.dim) continue;
      map.set(row.dim, (map.get(row.dim) ?? 0) + row.value);
    }
    return map;
  };
  const channelMap = sumByDim("channel_sessions");
  const channelTotal = [...channelMap.values()].reduce((a, b) => a + b, 0);
  const channels = [...channelMap.entries()]
    .map(([name, sessions]) => ({
      name,
      sessions,
      share: channelTotal > 0 ? sessions / channelTotal : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions);

  const productRevenue = sumByDim("product_revenue");
  const productUnits = sumByDim("product_units");
  const products = [...productRevenue.entries()]
    .map(([title, revenue]) => ({
      title,
      revenue,
      units: productUnits.get(title) ?? 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const totals = totalsOf(rowsNow);
  const adSources: AdSourceBreakdown[] = AD_SOURCES.filter((s) =>
    selectedSources.includes(s),
  ).map((source) => {
    const get = (m: MetricKey) => totals.get(key(source, m)) ?? 0;
    const spend = get("spend");
    const clicks = get("clicks");
    const purchases = get("platform_purchases");
    const platformRevenue = get("platform_revenue");
    return {
      source,
      label: SOURCE_LABELS[source],
      spend,
      impressions: get("impressions"),
      clicks,
      purchases,
      platformRevenue,
      ctr: ratio(clicks, get("impressions")),
      cpc: ratio(spend, clicks),
      roas: ratio(platformRevenue, spend),
      costPerPurchase: ratio(spend, purchases),
    };
  });

  return {
    range,
    previousRange,
    selectedSources,
    statuses,
    isSample: statuses.some((s) => s.isSample),
    currency,
    kpis,
    daily: [...byDay.values()],
    channels,
    products,
    adSources,
  };
}
