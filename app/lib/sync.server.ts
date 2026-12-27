/**
 * Sync service: pulls one account's daily numbers from its provider and
 * replaces that date range in DailyMetric, recording a SyncRun.
 *
 * Replacing the whole range (delete + insert in one transaction) means late
 * conversions, refunds and renamed products are always reflected, and a
 * re-sync never duplicates rows.
 */
import type { Connection, ConnectedAccount } from "@prisma/client";
import prisma from "../db.server";
import { decrypt, encrypt } from "./crypto.server";
import { lastNDays } from "../features/dashboard/dates";
import type { DateRange, MetricRow } from "../features/dashboard/types";
import { fetchShopifyDaily, shopifyAccountInfo } from "../connectors/shopify.server";
import { fetchGa4Daily, fetchGoogleAdsDaily, refreshGoogleToken } from "../connectors/google.server";
import { fetchMetaDaily } from "../connectors/meta.server";
import { ProviderError, ReconnectRequired } from "../connectors/types";

const BACKFILL_DAYS = 90;
const ROLLING_DAYS = 30;
const STALE_RUN_MS = 15 * 60 * 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The store itself is always an account (no extra sign-in needed). */
export async function ensureShopifyAccount(shop: string) {
  const existing = await prisma.connectedAccount.findUnique({
    where: { shop_source_externalId: { shop, source: "shopify", externalId: shop } },
  });
  if (existing) return existing;
  const info = await shopifyAccountInfo(shop);
  return prisma.connectedAccount.create({
    data: {
      shop,
      source: "shopify",
      externalId: shop,
      name: info.name,
      currency: info.currency ?? null,
      timeZone: info.timeZone ?? null,
    },
  });
}

/** A valid access token for a connection, refreshing Google tokens when near expiry. */
export async function accessTokenFor(connection: Connection): Promise<string> {
  try {
    if (connection.status === "needs_reconnect") throw new ReconnectRequired();
    const soon = Date.now() + 60_000;
    if (connection.provider === "google") {
      if (connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() > soon) {
        return decrypt(connection.encryptedAccessToken);
      }
      if (!connection.encryptedRefreshToken) throw new ReconnectRequired();
      const fresh = await refreshGoogleToken(decrypt(connection.encryptedRefreshToken));
      await prisma.connection.update({
        where: { id: connection.id },
        data: { encryptedAccessToken: encrypt(fresh.accessToken), tokenExpiresAt: fresh.expiresAt },
      });
      return fresh.accessToken;
    }
    // Meta long-lived tokens can't be refreshed silently; they need a new sign-in.
    if (connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() < soon) {
      throw new ReconnectRequired("Meta access expired. Reconnect to resume syncing.");
    }
    return decrypt(connection.encryptedAccessToken);
  } catch (error) {
    if (error instanceof ReconnectRequired) {
      await prisma.connection.update({
        where: { id: connection.id },
        data: { status: "needs_reconnect", lastError: error.message },
      });
    }
    throw error;
  }
}

async function fetchRows(
  account: ConnectedAccount & { connection: Connection | null },
  range: DateRange,
): Promise<MetricRow[]> {
  if (account.source === "shopify") {
    return fetchShopifyDaily(account.shop, account.timeZone, range);
  }
  if (!account.connection) throw new ReconnectRequired("This account has no sign-in.");
  const token = await accessTokenFor(account.connection);
  switch (account.source) {
    case "ga4":
      return fetchGa4Daily(token, account.externalId, range);
    case "google_ads":
      return fetchGoogleAdsDaily(token, account.externalId, range);
    case "meta":
      return fetchMetaDaily(token, account.externalId, range);
    default:
      throw new ProviderError(`Unknown source ${account.source}`);
  }
}

async function withRetries<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      const retryable = error instanceof ProviderError && error.retryable;
      if (!retryable || i >= attempts - 1) throw error;
      await sleep(2000 * 2 ** i + Math.random() * 500);
    }
  }
}

export interface SyncResult {
  accountId: string;
  status: "success" | "error" | "skipped";
  rowsWritten: number;
  error?: string;
}

export async function syncAccount(accountId: string, range?: DateRange): Promise<SyncResult> {
  const account = await prisma.connectedAccount.findUnique({
    where: { id: accountId },
    include: { connection: true },
  });
  if (!account || !account.enabled) {
    return { accountId, status: "skipped", rowsWritten: 0 };
  }

  // One sync per account at a time; a run stuck for 15 minutes is ignored.
  const running = await prisma.syncRun.findFirst({
    where: { accountId, status: "running", startedAt: { gt: new Date(Date.now() - STALE_RUN_MS) } },
  });
  if (running) return { accountId, status: "skipped", rowsWritten: 0 };

  const hasData = await prisma.syncRun.count({ where: { accountId, status: "success" } });
  const syncRange = range ?? lastNDays(hasData ? ROLLING_DAYS : BACKFILL_DAYS);
  const run = await prisma.syncRun.create({
    data: { accountId, rangeStart: syncRange.start, rangeEnd: syncRange.end },
  });

  try {
    const rows = await withRetries(() => fetchRows(account, syncRange));
    await prisma.$transaction([
      prisma.dailyMetric.deleteMany({
        where: { accountId, date: { gte: syncRange.start, lte: syncRange.end } },
      }),
      prisma.dailyMetric.createMany({
        data: rows.map((r) => ({
          shop: account.shop,
          source: account.source,
          accountId,
          date: r.date,
          metric: r.metric,
          dim: r.dim ?? "",
          value: r.value,
        })),
      }),
    ]);
    await prisma.syncRun.update({
      where: { id: run.id },
      data: { status: "success", rowsWritten: rows.length, finishedAt: new Date() },
    });
    if (account.connection?.status === "error") {
      await prisma.connection.update({
        where: { id: account.connection.id },
        data: { status: "active", lastError: null },
      });
    }
    return { accountId, status: "success", rowsWritten: rows.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.syncRun.update({
      where: { id: run.id },
      data: { status: "error", error: message.slice(0, 1000), finishedAt: new Date() },
    });
    if (account.connection && !(error instanceof ReconnectRequired)) {
      await prisma.connection.update({
        where: { id: account.connection.id },
        data: { status: "error", lastError: message.slice(0, 500) },
      });
    }
    return { accountId, status: "error", rowsWritten: 0, error: message };
  }
}

/** Sync every enabled account of a shop, one after another (gentle on rate limits). */
export async function syncShop(shop: string, sources?: string[]) {
  const accounts = await prisma.connectedAccount.findMany({
    where: { shop, enabled: true, ...(sources ? { source: { in: sources } } : {}) },
  });
  const results: SyncResult[] = [];
  for (const account of accounts) results.push(await syncAccount(account.id));
  return results;
}

/**
 * Run a sync without making the request wait for it.
 * Note: in-process for now; the scheduled worker (pg-boss on Postgres) replaces this.
 */
export function syncInBackground(task: () => Promise<unknown>) {
  void task().catch((error) => console.error("[pulseboard] background sync failed", error));
}

const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * Stand-in for the scheduled worker: when the dashboard opens, re-sync any
 * enabled account whose last successful sync is older than 6 hours.
 */
export async function refreshIfStale(shop: string) {
  try {
    await ensureShopifyAccount(shop);
  } catch (error) {
    console.warn("[pulseboard] could not read shop details", error);
  }
  const accounts = await prisma.connectedAccount.findMany({
    where: { shop, enabled: true },
    include: { syncRuns: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  const stale = accounts.filter((a) => {
    const run = a.syncRuns[0];
    if (!run) return true;
    if (run.status === "running") return false;
    return Date.now() - (run.finishedAt ?? run.startedAt).getTime() > REFRESH_AFTER_MS;
  });
  if (stale.length === 0) return;
  syncInBackground(async () => {
    for (const a of stale) await syncAccount(a.id);
  });
}
