/**
 * Integration test: synced rows in the database reach the dashboard, and
 * unsynced sources stay labelled as sample data. Uses the local SQLite
 * database with a throwaway shop that is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import prisma from "../../db.server";
import { contextFor } from "./data.server";
import { buildDashboardData } from "./metrics";
import { lastNDays } from "./dates";

const shop = `test-${Date.now()}.myshopify.com`;

beforeAll(async () => {
  const range = lastNDays(2);
  const account = await prisma.connectedAccount.create({
    data: { shop, source: "shopify", externalId: shop, name: "Test store", currency: "INR", timeZone: "Asia/Kolkata" },
  });
  const meta = await prisma.connectedAccount.create({
    data: { shop, source: "meta", externalId: "act_1", name: "Test ads", currency: "USD" },
  });
  await prisma.syncRun.createMany({
    data: [account, meta].map((a) => ({
      accountId: a.id,
      rangeStart: range.start,
      rangeEnd: range.end,
      status: "success",
      finishedAt: new Date(),
    })),
  });
  await prisma.dailyMetric.createMany({
    data: [
      { shop, source: "shopify", accountId: account.id, date: range.end, metric: "revenue", value: 5000 },
      { shop, source: "shopify", accountId: account.id, date: range.end, metric: "orders", value: 2 },
      { shop, source: "meta", accountId: meta.id, date: range.end, metric: "spend", value: 1000 },
    ],
  });
});

afterAll(async () => {
  await prisma.connectedAccount.deleteMany({ where: { shop } }); // cascades to metrics and runs
  await prisma.$disconnect();
});

describe("contextFor", () => {
  it("reads synced sources from the database and samples the rest", async () => {
    const ctx = await contextFor(shop);
    const data = await buildDashboardData(ctx.sources, lastNDays(2), ["shopify", "ga4", "meta", "google_ads"], ctx.currency);

    expect(data.kpis.revenue.value).toBe(5000);
    expect(data.kpis.orders.value).toBe(2);
    const live = data.statuses.filter((s) => !s.isSample).map((s) => s.id).sort();
    expect(live).toEqual(["meta", "shopify"]);
    // New customers aren't synced from Shopify yet, so the KPI says why.
    expect(data.kpis.new_customers.unavailable).toMatch(/customer access/);
  });

  it("warns when an ad account's currency differs from the store's", async () => {
    const ctx = await contextFor(shop);
    expect(ctx.currency).toBe("INR");
    expect(ctx.warnings.join(" ")).toMatch(/USD/);
  });

  it("gives an unknown shop sample data only", async () => {
    const ctx = await contextFor("nobody.myshopify.com");
    const statuses = await Promise.all(ctx.sources.map((s) => s.status()));
    expect(statuses.every((s) => s.isSample)).toBe(true);
  });
});
