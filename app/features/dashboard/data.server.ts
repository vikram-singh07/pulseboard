/**
 * Server-side entry point for dashboard data. Reads the date range and source
 * filter from the URL, so filters work as plain links (and before JS loads).
 *
 * Per source: synced numbers from the database once that source has synced
 * successfully; until then, clearly labelled sample data.
 */
import prisma from "../../db.server";
import type { DataSource, SourceId } from "./types";
import { ALL_SOURCES, SOURCE_LABELS } from "./types";
import { createSampleSource } from "./sample-data";
import { createDbSource } from "./db-source.server";
import { buildDashboardData } from "./metrics";
import { lastNDays, RANGE_OPTIONS, type RangeOption } from "./dates";

interface ShopContext {
  sources: DataSource[];
  currency: string;
  warnings: string[];
}

export async function contextFor(shop: string | null): Promise<ShopContext> {
  if (!shop) {
    return { sources: ALL_SOURCES.map(createSampleSource), currency: "INR", warnings: [] };
  }

  const accounts = await prisma.connectedAccount.findMany({
    where: { shop, enabled: true },
    include: {
      syncRuns: { where: { status: "success" }, orderBy: { finishedAt: "desc" }, take: 1 },
    },
  });

  const storeCurrency = accounts.find((a) => a.source === "shopify")?.currency ?? "INR";
  const warnings: string[] = [];

  const sources = ALL_SOURCES.map((id) => {
    const synced = accounts.filter((a) => a.source === id && a.syncRuns.length > 0);
    if (synced.length === 0) return createSampleSource(id);
    const lastSyncedAt = synced
      .map((a) => a.syncRuns[0].finishedAt)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    for (const a of synced) {
      if (a.currency && a.currency !== storeCurrency) {
        warnings.push(
          `${SOURCE_LABELS[id]} account "${a.name}" reports in ${a.currency}, the store sells in ${storeCurrency}. Currency conversion is not applied yet, so blended numbers mix currencies.`,
        );
      }
    }
    return createDbSource(shop, id, lastSyncedAt);
  });

  return { sources, currency: storeCurrency, warnings };
}

export function parseFilters(url: URL) {
  const daysParam = Number(url.searchParams.get("days"));
  const days: RangeOption = (RANGE_OPTIONS as readonly number[]).includes(daysParam)
    ? (daysParam as RangeOption)
    : 30;
  const sourcesParam = url.searchParams.get("sources");
  const parsed = sourcesParam
    ?.split(",")
    .filter((s): s is SourceId => (ALL_SOURCES as string[]).includes(s));
  const sources = parsed && parsed.length > 0 ? parsed : ALL_SOURCES;
  return { days, sources };
}

export async function loadDashboard(request: Request, shop: string | null) {
  const { days, sources } = parseFilters(new URL(request.url));
  const context = await contextFor(shop);
  const data = await buildDashboardData(context.sources, lastNDays(days), sources, context.currency);
  return { data: { ...data, warnings: context.warnings }, days };
}
