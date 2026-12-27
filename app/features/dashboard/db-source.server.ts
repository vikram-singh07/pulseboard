/**
 * DataSource backed by synced rows in DailyMetric. Replaces the sample source
 * for a channel once that channel has synced successfully at least once.
 */
import prisma from "../../db.server";
import type { DataSource, MetricKey, MetricRow, SourceId } from "./types";
import { SOURCE_LABELS } from "./types";

const MISSING: Partial<Record<SourceId, Partial<Record<MetricKey, string>>>> = {
  // New vs returning needs read_customers + protected customer data approval.
  shopify: { new_customers: "Needs Shopify customer access (coming next)" },
};

export function createDbSource(shop: string, id: SourceId, lastSyncedAt: Date | null): DataSource {
  return {
    id,
    label: SOURCE_LABELS[id],
    missingMetrics: MISSING[id],
    async status() {
      return {
        id,
        label: SOURCE_LABELS[id],
        connected: true,
        isSample: false,
        lastSyncedAt: lastSyncedAt?.toISOString() ?? null,
      };
    },
    async fetchRows(range) {
      const rows = await prisma.dailyMetric.findMany({
        where: {
          shop,
          source: id,
          account: { enabled: true },
          date: { gte: range.start, lte: range.end },
        },
        select: { date: true, metric: true, dim: true, value: true },
      });
      return rows.map(
        (r): MetricRow => ({
          date: r.date,
          source: id,
          metric: r.metric as MetricKey,
          value: r.value,
          ...(r.dim ? { dim: r.dim } : {}),
        }),
      );
    },
  };
}
