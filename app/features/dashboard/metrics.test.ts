import { describe, expect, it } from "vitest";
import { buildDashboardData } from "./metrics";
import type { DataSource, MetricRow, SourceId } from "./types";

const range = { start: "2026-12-01", end: "2026-12-02" };

function source(id: SourceId, rows: MetricRow[], missingMetrics?: DataSource["missingMetrics"]): DataSource {
  return {
    id,
    label: id,
    missingMetrics,
    status: async () => ({ id, label: id, connected: true, isSample: false, lastSyncedAt: null }),
    fetchRows: async (r) => rows.filter((row) => row.date >= r.start && row.date <= r.end),
  };
}

const shopify = source("shopify", [
  { date: "2026-12-01", source: "shopify", metric: "revenue", value: 10000 },
  { date: "2026-12-01", source: "shopify", metric: "orders", value: 5 },
  { date: "2026-12-02", source: "shopify", metric: "revenue", value: 30000 },
  { date: "2026-12-02", source: "shopify", metric: "orders", value: 15 },
  { date: "2026-12-02", source: "shopify", metric: "new_customers", value: 10 },
]);
const meta = source("meta", [
  { date: "2026-12-01", source: "meta", metric: "spend", value: 4000 },
  { date: "2026-12-01", source: "meta", metric: "impressions", value: 100000 },
  { date: "2026-12-01", source: "meta", metric: "clicks", value: 1000 },
  { date: "2026-12-01", source: "meta", metric: "platform_revenue", value: 12000 },
]);
const google = source("google_ads", [
  { date: "2026-12-02", source: "google_ads", metric: "spend", value: 6000 },
  { date: "2026-12-02", source: "google_ads", metric: "impressions", value: 10000 },
  { date: "2026-12-02", source: "google_ads", metric: "clicks", value: 500 },
  { date: "2026-12-02", source: "google_ads", metric: "platform_revenue", value: 18000 },
]);

describe("buildDashboardData", () => {
  it("computes blended ROAS as Shopify revenue ÷ total ad spend", async () => {
    const data = await buildDashboardData([shopify, meta, google], range, ["shopify", "meta", "google_ads"]);
    expect(data.kpis.revenue.value).toBe(40000);
    expect(data.kpis.ad_spend.value).toBe(10000);
    expect(data.kpis.blended_roas.value).toBe(4);
    expect(data.kpis.aov.value).toBe(2000);
    expect(data.kpis.cac.value).toBe(1000);
  });

  it("recomputes ratios from totals instead of averaging", async () => {
    const data = await buildDashboardData([meta, google], range, ["meta", "google_ads"]);
    // Meta CTR 1%, Google CTR 5%; the blended CTR is 1,500 ÷ 110,000, not the 3% average.
    expect(data.kpis.ctr.value).toBeCloseTo(1500 / 110000, 10);
    expect(data.kpis.cpc.value).toBeCloseTo(10000 / 1500, 10);
    expect(data.kpis.platform_roas.value).toBe(3);
  });

  it("explains KPIs whose sources are not selected", async () => {
    const data = await buildDashboardData([shopify, meta], range, ["meta"]);
    expect(data.kpis.revenue.value).toBeNull();
    expect(data.kpis.revenue.unavailable).toBe("Needs Shopify");
    expect(data.kpis.blended_roas.unavailable).toMatch(/Shopify/);
  });

  it("hides KPIs a connected source can't provide yet", async () => {
    const limited = source("shopify", [], { new_customers: "Needs customer access" });
    const data = await buildDashboardData([limited, meta], range, ["shopify", "meta"]);
    expect(data.kpis.new_customers.unavailable).toBe("Needs customer access");
    expect(data.kpis.cac.unavailable).toBe("Needs customer access");
  });

  it("only counts selected ad sources in spend", async () => {
    const data = await buildDashboardData([shopify, meta, google], range, ["shopify", "meta"]);
    expect(data.kpis.ad_spend.value).toBe(4000);
    expect(data.adSources.map((s) => s.source)).toEqual(["meta"]);
  });
});
