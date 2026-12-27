import { describe, expect, it } from "vitest";
import {
  aggregateShopifyOrders,
  localDate,
  parseGa4Sessions,
  parseGoogleAdsStream,
  parseMetaInsights,
  type ShopifyOrderNode,
} from "./parse";
import type { MetricRow } from "../features/dashboard/types";

const value = (rows: MetricRow[], date: string, metric: string, dim?: string) =>
  rows.find((r) => r.date === date && r.metric === metric && (r.dim ?? undefined) === dim)?.value;

function order(partial: Partial<ShopifyOrderNode> & { createdAt: string; amount: string }): ShopifyOrderNode {
  return {
    createdAt: partial.createdAt,
    test: partial.test ?? false,
    cancelledAt: partial.cancelledAt ?? null,
    currentSubtotalPriceSet: { shopMoney: { amount: partial.amount } },
    lineItems: partial.lineItems ?? {
      nodes: [{ title: "Tee", currentQuantity: 1, discountedTotalSet: { shopMoney: { amount: partial.amount } } }],
    },
  };
}

describe("localDate", () => {
  it("uses the store's time zone, not UTC", () => {
    // 20:00 UTC on 1 Dec is already 2 Dec in India (UTC+5:30).
    expect(localDate("2026-12-01T20:00:00Z", "Asia/Kolkata")).toBe("2026-12-02");
    expect(localDate("2026-12-01T20:00:00Z", "UTC")).toBe("2026-12-01");
  });
});

describe("aggregateShopifyOrders", () => {
  const range = { start: "2026-12-01", end: "2026-12-02" };

  it("sums revenue, orders and products per local day", () => {
    const rows = aggregateShopifyOrders(
      [
        order({ createdAt: "2026-12-01T05:00:00Z", amount: "1000.50" }),
        order({ createdAt: "2026-12-01T06:00:00Z", amount: "499.50" }),
        order({ createdAt: "2026-12-01T20:00:00Z", amount: "2000" }), // 2 Dec in IST
      ],
      "Asia/Kolkata",
      range,
    );
    expect(value(rows, "2026-12-01", "revenue")).toBe(1500);
    expect(value(rows, "2026-12-01", "orders")).toBe(2);
    expect(value(rows, "2026-12-02", "revenue")).toBe(2000);
    expect(value(rows, "2026-12-01", "product_units", "Tee")).toBe(2);
  });

  it("skips cancelled orders, test orders (unless asked) and dates outside the range", () => {
    const orders = [
      order({ createdAt: "2026-12-01T05:00:00Z", amount: "100", cancelledAt: "2026-12-01T06:00:00Z" }),
      order({ createdAt: "2026-12-01T05:00:00Z", amount: "200", test: true }),
      order({ createdAt: "2026-11-30T05:00:00Z", amount: "300" }),
    ];
    expect(aggregateShopifyOrders(orders, "UTC", range)).toEqual([]);
    const withTests = aggregateShopifyOrders(orders, "UTC", range, true);
    expect(value(withTests, "2026-12-01", "revenue")).toBe(200);
  });

  it("keeps the full product name when it contains |", () => {
    const item = (title: string) => ({
      title,
      currentQuantity: 1,
      discountedTotalSet: { shopMoney: { amount: "500" } },
    });
    const rows = aggregateShopifyOrders(
      [
        order({
          createdAt: "2026-12-01T05:00:00Z",
          amount: "1000",
          lineItems: { nodes: [item("Kurta | Blue"), item("Kurta | Red")] },
        }),
      ],
      "UTC",
      range,
    );
    expect(value(rows, "2026-12-01", "product_revenue", "Kurta | Blue")).toBe(500);
    expect(value(rows, "2026-12-01", "product_revenue", "Kurta | Red")).toBe(500);
  });

  it("ignores fully refunded line items", () => {
    const rows = aggregateShopifyOrders(
      [
        order({
          createdAt: "2026-12-01T05:00:00Z",
          amount: "500",
          lineItems: {
            nodes: [
              { title: "Kept", currentQuantity: 1, discountedTotalSet: { shopMoney: { amount: "500" } } },
              { title: "Returned", currentQuantity: 0, discountedTotalSet: { shopMoney: { amount: "900" } } },
            ],
          },
        }),
      ],
      "UTC",
      range,
    );
    expect(value(rows, "2026-12-01", "product_revenue", "Kept")).toBe(500);
    expect(value(rows, "2026-12-01", "product_revenue", "Returned")).toBeUndefined();
  });
});

describe("parseGa4Sessions", () => {
  it("returns channel rows plus a daily total", () => {
    const rows = parseGa4Sessions({
      rows: [
        { dimensionValues: [{ value: "20261201" }, { value: "Paid Social" }], metricValues: [{ value: "120" }] },
        { dimensionValues: [{ value: "20261201" }, { value: "Organic Search" }], metricValues: [{ value: "80" }] },
      ],
    });
    expect(value(rows, "2026-12-01", "channel_sessions", "Paid Social")).toBe(120);
    expect(value(rows, "2026-12-01", "sessions")).toBe(200);
  });

  it("handles an empty report", () => {
    expect(parseGa4Sessions({})).toEqual([]);
  });
});

describe("parseGoogleAdsStream", () => {
  it("converts micros to currency and sums batches", () => {
    const rows = parseGoogleAdsStream([
      {
        results: [
          {
            segments: { date: "2026-12-01" },
            metrics: { costMicros: "12500000", impressions: "1000", clicks: "40", conversions: 2.5, conversionsValue: 4000 },
          },
        ],
      },
      { results: [{ segments: { date: "2026-12-01" }, metrics: { costMicros: "2500000", clicks: "10" } }] },
    ]);
    expect(value(rows, "2026-12-01", "spend")).toBe(15);
    expect(value(rows, "2026-12-01", "clicks")).toBe(50);
    expect(value(rows, "2026-12-01", "platform_purchases")).toBe(2.5);
    expect(value(rows, "2026-12-01", "platform_revenue")).toBe(4000);
  });
});

describe("parseMetaInsights", () => {
  it("prefers omni_purchase over pixel purchase to avoid double counting", () => {
    const rows = parseMetaInsights([
      {
        date_start: "2026-12-01",
        spend: "1234.56",
        impressions: "50000",
        clicks: "700",
        actions: [
          { action_type: "purchase", value: "9" },
          { action_type: "omni_purchase", value: "10" },
        ],
        action_values: [{ action_type: "omni_purchase", value: "25000" }],
      },
    ]);
    expect(value(rows, "2026-12-01", "spend")).toBe(1234.56);
    expect(value(rows, "2026-12-01", "platform_purchases")).toBe(10);
    expect(value(rows, "2026-12-01", "platform_revenue")).toBe(25000);
  });

  it("treats missing actions as zero", () => {
    const rows = parseMetaInsights([{ date_start: "2026-12-01", spend: "10" }]);
    expect(value(rows, "2026-12-01", "platform_purchases")).toBe(0);
  });
});
