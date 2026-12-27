/**
 * The widget library. Each entry says what it shows, which sources it needs,
 * its default size on the 12-column desktop grid, and how it renders.
 * Adding a widget = adding one entry here.
 */
import type { ReactNode } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardData, KpiKey } from "./metrics";
import type { SourceId } from "./types";
import { change, formatValue, shortDate, type ValueFormat } from "./format";

export type WidgetCategory = "Store" | "Traffic" | "Ads" | "Blended";

export interface WidgetDefinition {
  type: string;
  title: string;
  description: string;
  category: WidgetCategory;
  sources: SourceId[];
  size: { w: number; h: number; minW: number; minH: number };
  render: (data: DashboardData) => ReactNode;
}

const COLORS = {
  revenue: "#2f5bea",
  spend: "#e0631a",
  meta: "#3b6fe0",
  google_ads: "#1a9e6e",
  bar: "#5b7cf0",
};

/* ---------- KPI tile ---------- */

function KpiTile({
  data,
  kpi,
  format,
  lowerIsBetter = false,
  note,
}: {
  data: DashboardData;
  kpi: KpiKey;
  format: ValueFormat;
  lowerIsBetter?: boolean;
  note?: string;
}) {
  const { value, previous, unavailable } = data.kpis[kpi];
  if (unavailable) {
    return <p className="pb-widget__empty">{unavailable}</p>;
  }
  const delta = change(value, previous);
  const good = delta === null ? null : lowerIsBetter ? delta < 0 : delta > 0;
  return (
    <div className="pb-kpi">
      <p className="pb-kpi__value">{formatValue(value, format, data.currency)}</p>
      {delta !== null && (
        <p
          className={`pb-kpi__delta ${good ? "pb-kpi__delta--good" : "pb-kpi__delta--bad"}`}
        >
          <span aria-hidden="true">{delta >= 0 ? "▲" : "▼"}</span>{" "}
          {formatValue(Math.abs(delta), "percent")}
          <span className="pb-visually-hidden">
            {delta >= 0 ? " increase" : " decrease"}
          </span>{" "}
          <span className="pb-kpi__vs">vs previous period</span>
        </p>
      )}
      {note && <p className="pb-kpi__note">{note}</p>}
    </div>
  );
}

const kpiSize = { w: 3, h: 2, minW: 2, minH: 2 };

function kpi(
  type: KpiKey,
  title: string,
  description: string,
  category: WidgetCategory,
  sources: SourceId[],
  format: ValueFormat,
  options: { lowerIsBetter?: boolean; note?: string } = {},
): WidgetDefinition {
  return {
    type,
    title,
    description,
    category,
    sources,
    size: kpiSize,
    render: (data) => (
      <KpiTile data={data} kpi={type} format={format} {...options} />
    ),
  };
}

/* ---------- Charts and tables ---------- */

const axisProps = {
  tick: { fontSize: 11, fill: "#6b7280" },
  tickLine: false,
  axisLine: false,
} as const;

function RevenueVsSpend({ data }: { data: DashboardData }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#eef0f3" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} {...axisProps} />
        <YAxis
          width={56}
          tickFormatter={(v) => formatValue(v, "currency", data.currency)}
          {...axisProps}
        />
        <Tooltip
          labelFormatter={(l) => shortDate(String(l))}
          formatter={(v, name) => [
            formatValue(Number(v), "currency", data.currency, false),
            name,
          ]}
        />
        <Area
          type="monotone"
          dataKey="revenue"
          name="Revenue"
          stroke={COLORS.revenue}
          fill={COLORS.revenue}
          fillOpacity={0.12}
          strokeWidth={2}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="spend"
          name="Ad spend"
          stroke={COLORS.spend}
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function SpendByChannel({ data }: { data: DashboardData }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#eef0f3" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} {...axisProps} />
        <YAxis
          width={56}
          tickFormatter={(v) => formatValue(v, "currency", data.currency)}
          {...axisProps}
        />
        <Tooltip
          labelFormatter={(l) => shortDate(String(l))}
          formatter={(v, name) => [
            formatValue(Number(v), "currency", data.currency, false),
            name,
          ]}
        />
        {data.selectedSources.includes("meta") && (
          <Bar dataKey="meta" name="Meta Ads" stackId="s" fill={COLORS.meta} isAnimationActive={false} />
        )}
        {data.selectedSources.includes("google_ads") && (
          <Bar
            dataKey="google_ads"
            name="Google Ads"
            stackId="s"
            fill={COLORS.google_ads}
            isAnimationActive={false}
          />
        )}
      </BarChart>
    </ResponsiveContainer>
  );
}

function ShareBars({
  rows,
  valueLabel,
  format,
  currency,
}: {
  rows: Array<{ label: string; value: number; share: number }>;
  valueLabel: string;
  format: ValueFormat;
  currency: string;
}) {
  return (
    <ul className="pb-bars" aria-label={valueLabel}>
      {rows.map((row) => (
        <li key={row.label} className="pb-bars__row">
          <span className="pb-bars__label">{row.label}</span>
          <span className="pb-bars__value">
            {formatValue(row.value, format, currency)}
          </span>
          <span className="pb-bars__track" aria-hidden="true">
            <span
              className="pb-bars__fill"
              style={{ inlineSize: `${Math.max(2, row.share * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function TrafficBySource({ data }: { data: DashboardData }) {
  return (
    <ShareBars
      valueLabel="Sessions by channel"
      format="number"
      currency={data.currency}
      rows={data.channels.map((c) => ({
        label: c.name,
        value: c.sessions,
        share: c.share,
      }))}
    />
  );
}

function TopProducts({ data }: { data: DashboardData }) {
  const max = data.products[0]?.revenue ?? 1;
  return (
    <table className="pb-table">
      <thead>
        <tr>
          <th scope="col">Product</th>
          <th scope="col" className="pb-num">Units</th>
          <th scope="col" className="pb-num">Revenue</th>
        </tr>
      </thead>
      <tbody>
        {data.products.slice(0, 6).map((p) => (
          <tr key={p.title}>
            <td>
              <span className="pb-table__title">{p.title}</span>
              <span className="pb-table__bar" aria-hidden="true">
                <span style={{ inlineSize: `${(p.revenue / max) * 100}%` }} />
              </span>
            </td>
            <td className="pb-num">{formatValue(p.units, "number")}</td>
            <td className="pb-num">
              {formatValue(p.revenue, "currency", data.currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ChannelBreakdown({ data }: { data: DashboardData }) {
  const c = data.currency;
  const total = data.kpis;
  return (
    <table className="pb-table">
      <thead>
        <tr>
          <th scope="col">Source</th>
          <th scope="col" className="pb-num">Spend</th>
          <th scope="col" className="pb-num">CTR</th>
          <th scope="col" className="pb-num">CPC</th>
          <th scope="col" className="pb-num">Purchases*</th>
          <th scope="col" className="pb-num">Platform ROAS*</th>
        </tr>
      </thead>
      <tbody>
        {data.adSources.map((s) => (
          <tr key={s.source}>
            <th scope="row">{s.label}</th>
            <td className="pb-num">{formatValue(s.spend, "currency", c)}</td>
            <td className="pb-num">{formatValue(s.ctr, "percent")}</td>
            <td className="pb-num">{formatValue(s.cpc, "currency", c)}</td>
            <td className="pb-num">{formatValue(s.purchases, "number")}</td>
            <td className="pb-num">{formatValue(s.roas, "ratio")}</td>
          </tr>
        ))}
      </tbody>
      {data.adSources.length > 1 && (
        <tfoot>
          <tr>
            <th scope="row">All ads</th>
            <td className="pb-num">{formatValue(total.ad_spend.value, "currency", c)}</td>
            <td className="pb-num">{formatValue(total.ctr.value, "percent")}</td>
            <td className="pb-num">{formatValue(total.cpc.value, "currency", c)}</td>
            <td className="pb-num">
              {formatValue(
                data.adSources.reduce((a, s) => a + s.purchases, 0),
                "number",
              )}
            </td>
            <td className="pb-num">{formatValue(total.platform_roas.value, "ratio")}</td>
          </tr>
        </tfoot>
      )}
      <caption className="pb-table__caption">
        * As reported by each platform. Platforms count the same sale more than
        once, so compare with Blended ROAS.
      </caption>
    </table>
  );
}

function needs(
  data: DashboardData,
  sources: SourceId[],
  mode: "all" | "any",
  node: ReactNode,
  message: string,
) {
  const ok =
    mode === "all"
      ? sources.every((s) => data.selectedSources.includes(s))
      : sources.some((s) => data.selectedSources.includes(s));
  return ok ? node : <p className="pb-widget__empty">{message}</p>;
}

/* ---------- Registry ---------- */

export const WIDGETS: WidgetDefinition[] = [
  kpi("revenue", "Revenue", "Net sales from Shopify orders.", "Store", ["shopify"], "currency"),
  kpi("orders", "Orders", "Number of Shopify orders.", "Store", ["shopify"], "number"),
  kpi("aov", "Average order value", "Revenue ÷ orders.", "Store", ["shopify"], "currency"),
  kpi("new_customers", "New customers", "Customers placing their first order.", "Store", ["shopify"], "number"),
  kpi("sessions", "Sessions", "Website sessions from GA4.", "Traffic", ["ga4"], "number"),
  kpi(
    "conversion_rate",
    "Conversion rate",
    "Shopify orders ÷ GA4 sessions.",
    "Traffic",
    ["shopify", "ga4"],
    "percent",
  ),
  kpi("ad_spend", "Ad spend", "Total spend across selected ad sources.", "Ads", ["meta", "google_ads"], "currency", {
    lowerIsBetter: true,
  }),
  kpi(
    "blended_roas",
    "Blended ROAS (MER)",
    "Shopify revenue ÷ total ad spend. The honest return on ads.",
    "Blended",
    ["shopify", "meta", "google_ads"],
    "ratio",
  ),
  kpi(
    "platform_roas",
    "Platform ROAS (reported)",
    "Revenue the ad platforms claim ÷ spend. Platforms double-count, so this runs higher than blended ROAS.",
    "Ads",
    ["meta", "google_ads"],
    "ratio",
  ),
  kpi("cac", "Blended CAC", "Total ad spend ÷ new customers.", "Blended", ["shopify", "meta", "google_ads"], "currency", {
    lowerIsBetter: true,
  }),
  kpi("cpc", "CPC", "Cost per click across ad sources.", "Ads", ["meta", "google_ads"], "currency", {
    lowerIsBetter: true,
  }),
  kpi("ctr", "CTR", "Clicks ÷ impressions across ad sources.", "Ads", ["meta", "google_ads"], "percent"),
  kpi("cpm", "CPM", "Cost per 1,000 impressions.", "Ads", ["meta", "google_ads"], "currency", {
    lowerIsBetter: true,
  }),
  kpi(
    "cost_per_purchase",
    "Cost per purchase",
    "Spend ÷ purchases reported by ad platforms.",
    "Ads",
    ["meta", "google_ads"],
    "currency",
    { lowerIsBetter: true },
  ),
  {
    type: "revenue_vs_spend",
    title: "Revenue vs ad spend",
    description: "Daily Shopify revenue against total ad spend.",
    category: "Blended",
    sources: ["shopify", "meta", "google_ads"],
    size: { w: 8, h: 5, minW: 4, minH: 4 },
    render: (data) =>
      needs(data, ["shopify"], "all", <RevenueVsSpend data={data} />, "Needs Shopify"),
  },
  {
    type: "spend_by_channel",
    title: "Ad spend by channel",
    description: "Daily spend split by Meta and Google Ads.",
    category: "Ads",
    sources: ["meta", "google_ads"],
    size: { w: 4, h: 5, minW: 3, minH: 4 },
    render: (data) =>
      needs(data, ["meta", "google_ads"], "any", <SpendByChannel data={data} />, "Needs an ad source"),
  },
  {
    type: "channel_breakdown",
    title: "Ads by source",
    description: "Spend, CTR, CPC, purchases and ROAS per ad platform, with totals.",
    category: "Blended",
    sources: ["meta", "google_ads"],
    size: { w: 8, h: 4, minW: 4, minH: 3 },
    render: (data) =>
      needs(data, ["meta", "google_ads"], "any", <ChannelBreakdown data={data} />, "Needs an ad source"),
  },
  {
    type: "traffic_by_source",
    title: "Traffic by source",
    description: "GA4 sessions split by channel.",
    category: "Traffic",
    sources: ["ga4"],
    size: { w: 4, h: 4, minW: 3, minH: 3 },
    render: (data) => needs(data, ["ga4"], "all", <TrafficBySource data={data} />, "Needs GA4"),
  },
  {
    type: "top_products",
    title: "Top products",
    description: "Best sellers by revenue from Shopify.",
    category: "Store",
    sources: ["shopify"],
    size: { w: 4, h: 5, minW: 3, minH: 4 },
    render: (data) => needs(data, ["shopify"], "all", <TopProducts data={data} />, "Needs Shopify"),
  },
];

export const WIDGET_MAP = new Map(WIDGETS.map((w) => [w.type, w]));

export const DEFAULT_WIDGETS = [
  "revenue",
  "orders",
  "ad_spend",
  "blended_roas",
  "revenue_vs_spend",
  "spend_by_channel",
  "channel_breakdown",
  "traffic_by_source",
];
