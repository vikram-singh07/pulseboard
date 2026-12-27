/**
 * Sample connectors: realistic, deterministic numbers for an Indian D2C
 * apparel brand selling in INR. Same date in = same numbers out, so screenshots
 * and tests are stable. Everything produced here is labelled as sample data.
 */
import type {
  DataSource,
  DateRange,
  ISODate,
  MetricRow,
  SourceId,
} from "./types";
import { SOURCE_LABELS } from "./types";
import { eachDay } from "./dates";

const PRODUCTS: Array<[title: string, share: number, price: number]> = [
  ["Oversized Heavyweight Tee", 0.22, 1299],
  ["Relaxed Cargo Pants", 0.16, 2499],
  ["Washed Denim Overshirt", 0.12, 2899],
  ["Boxy Pocket Tee", 0.11, 999],
  ["Fleece Zip Hoodie", 0.1, 3199],
  ["Ribbed Tank Top", 0.09, 799],
  ["Pleated Wide Trousers", 0.08, 2699],
  ["Canvas Tote Bag", 0.07, 699],
  ["Logo Socks (3-pack)", 0.05, 499],
];

const CHANNELS: Array<[name: string, share: number]> = [
  ["Paid social", 0.34],
  ["Paid search", 0.17],
  ["Organic search", 0.2],
  ["Direct", 0.15],
  ["Email & SMS", 0.08],
  ["Referral", 0.06],
];

/** Small seeded PRNG (mulberry32): stable noise per day and metric. */
function rand(seed: number): number {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function dayNumber(date: ISODate): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

/** Multiplier around 1 with +-spread noise, stable for (day, salt). */
function noise(day: number, salt: number, spread: number): number {
  return 1 + (rand(day * 97 + salt) - 0.5) * 2 * spread;
}

interface DayShape {
  sessions: number;
  metaSpend: number;
  googleSpend: number;
  cvr: number;
  aov: number;
}

/** The underlying "truth" for one day, shared by all sample sources. */
function shapeOf(date: ISODate): DayShape {
  const day = dayNumber(date);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekend = weekday === 0 || weekday === 6 ? 1.18 : 1;
  const growth = 1 + ((day % 365) / 365) * 0.25;
  // A 4-day sale every ~6 weeks lifts traffic, conversion and spend.
  const inSale = day % 42 < 4;
  const sale = inSale ? 1.6 : 1;

  return {
    sessions: 5200 * weekend * growth * sale * noise(day, 1, 0.12),
    metaSpend: 21000 * growth * (inSale ? 1.45 : 1) * noise(day, 2, 0.15),
    googleSpend: 11500 * growth * (inSale ? 1.25 : 1) * noise(day, 3, 0.12),
    cvr: 0.0165 * (inSale ? 1.35 : 1) * noise(day, 4, 0.1),
    aov: 1850 * (inSale ? 0.9 : 1) * noise(day, 5, 0.06),
  };
}

function shopifyRows(date: ISODate): MetricRow[] {
  const s = shapeOf(date);
  const day = dayNumber(date);
  const orders = Math.round(s.sessions * s.cvr);
  const revenue = Math.round(orders * s.aov);
  const rows: MetricRow[] = [
    { date, source: "shopify", metric: "orders", value: orders },
    { date, source: "shopify", metric: "revenue", value: revenue },
    {
      date,
      source: "shopify",
      metric: "new_customers",
      value: Math.round(orders * 0.58 * noise(day, 6, 0.08)),
    },
  ];
  PRODUCTS.forEach(([title, share, price], idx) => {
    const productRevenue = revenue * share * noise(day, 20 + idx, 0.25);
    rows.push(
      {
        date,
        source: "shopify",
        metric: "product_revenue",
        value: Math.round(productRevenue),
        dim: title,
      },
      {
        date,
        source: "shopify",
        metric: "product_units",
        value: Math.max(0, Math.round(productRevenue / price)),
        dim: title,
      },
    );
  });
  return rows;
}

function ga4Rows(date: ISODate): MetricRow[] {
  const s = shapeOf(date);
  const day = dayNumber(date);
  const rows: MetricRow[] = [];
  let total = 0;
  CHANNELS.forEach(([name, share], idx) => {
    const value = Math.round(s.sessions * share * noise(day, 40 + idx, 0.15));
    total += value;
    rows.push({
      date,
      source: "ga4",
      metric: "channel_sessions",
      value,
      dim: name,
    });
  });
  rows.push({ date, source: "ga4", metric: "sessions", value: total });
  return rows;
}

function adRows(date: ISODate, source: "meta" | "google_ads"): MetricRow[] {
  const s = shapeOf(date);
  const day = dayNumber(date);
  const isMeta = source === "meta";
  const spend = Math.round(isMeta ? s.metaSpend : s.googleSpend);
  // Search CPMs run much higher than social; gives CPC of about ₹14 vs ₹13.
  const cpm = isMeta ? 185 : 450;
  const ctr = (isMeta ? 0.0135 : 0.034) * noise(day, isMeta ? 60 : 70, 0.12);
  const impressions = Math.round((spend / cpm) * 1000);
  const clicks = Math.round(impressions * ctr);
  const roas = (isMeta ? 2.6 : 3.3) * noise(day, isMeta ? 61 : 71, 0.18);
  const platformRevenue = Math.round(spend * roas);
  const purchases = Math.round(platformRevenue / s.aov);
  return [
    { date, source, metric: "spend", value: spend },
    { date, source, metric: "impressions", value: impressions },
    { date, source, metric: "clicks", value: clicks },
    { date, source, metric: "platform_purchases", value: purchases },
    { date, source, metric: "platform_revenue", value: platformRevenue },
  ];
}

const GENERATORS: Record<SourceId, (date: ISODate) => MetricRow[]> = {
  shopify: shopifyRows,
  ga4: ga4Rows,
  meta: (date) => adRows(date, "meta"),
  google_ads: (date) => adRows(date, "google_ads"),
};

export function createSampleSource(id: SourceId): DataSource {
  return {
    id,
    label: SOURCE_LABELS[id],
    async status() {
      return {
        id,
        label: SOURCE_LABELS[id],
        connected: true,
        isSample: true,
        lastSyncedAt: null,
      };
    },
    async fetchRows(range: DateRange) {
      return eachDay(range).flatMap(GENERATORS[id]);
    },
  };
}
