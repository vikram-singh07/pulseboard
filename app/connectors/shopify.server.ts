/**
 * Shopify connector: reads orders with the Admin GraphQL API using the app's
 * offline session (created when the store installs the app).
 *
 * Pages of 20 orders keep each query well under the 1,000-point cost cap, and
 * we pause when the leaky bucket runs low. For stores with large histories the
 * backfill should move to Bulk Operations (next step).
 */
import { unauthenticated } from "../shopify.server";
import type { DateRange, MetricRow } from "../features/dashboard/types";
import { addDays } from "../features/dashboard/dates";
import { aggregateShopifyOrders, type ShopifyOrderNode } from "./parse";
import { ProviderError, type AccountInfo } from "./types";

const ORDERS_QUERY = `#graphql
  query PulseboardOrders($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        createdAt
        test
        cancelledAt
        currentSubtotalPriceSet { shopMoney { amount } }
        lineItems(first: 30) {
          nodes {
            title
            currentQuantity
            discountedTotalSet { shopMoney { amount } }
          }
        }
      }
    }
  }`;

const SHOP_QUERY = `#graphql
  query PulseboardShop { shop { name myshopifyDomain ianaTimezone currencyCode } }`;

interface GraphQLBody<T> {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
  extensions?: {
    cost?: {
      requestedQueryCost: number;
      throttleStatus: { currentlyAvailable: number; restoreRate: number };
    };
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function query<T>(shop: string, gql: string, variables?: Record<string, unknown>) {
  const { admin } = await unauthenticated.admin(shop);
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await admin.graphql(gql, { variables });
    const body = (await response.json()) as GraphQLBody<T>;
    const throttled = body.errors?.some((e) => e.extensions?.code === "THROTTLED");
    if (throttled) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (body.errors?.length) {
      throw new ProviderError(`Shopify: ${body.errors.map((e) => e.message).join("; ")}`);
    }
    // Leave headroom in the bucket for the next page.
    const cost = body.extensions?.cost;
    if (cost && cost.throttleStatus.currentlyAvailable < cost.requestedQueryCost * 1.5) {
      const deficit = cost.requestedQueryCost * 1.5 - cost.throttleStatus.currentlyAvailable;
      await sleep(Math.ceil((deficit / cost.throttleStatus.restoreRate) * 1000));
    }
    return body.data as T;
  }
  throw new ProviderError("Shopify kept throttling the request.", true);
}

export async function shopifyAccountInfo(shop: string): Promise<AccountInfo> {
  const data = await query<{
    shop: { name: string; myshopifyDomain: string; ianaTimezone: string; currencyCode: string };
  }>(shop, SHOP_QUERY);
  return {
    source: "shopify",
    externalId: data.shop.myshopifyDomain,
    name: data.shop.name,
    currency: data.shop.currencyCode,
    timeZone: data.shop.ianaTimezone,
  };
}

export async function fetchShopifyDaily(
  shop: string,
  timeZone: string | null,
  range: DateRange,
): Promise<MetricRow[]> {
  // Widen by a day each side in UTC; exact local dates are filtered after.
  const search = `created_at:>='${addDays(range.start, -1)}T00:00:00Z' created_at:<='${addDays(range.end, 1)}T23:59:59Z'`;
  const orders: ShopifyOrderNode[] = [];
  let after: string | null = null;
  do {
    const data: {
      orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyOrderNode[] };
    } = await query(shop, ORDERS_QUERY, { first: 20, after, query: search });
    orders.push(...data.orders.nodes);
    after = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (after);

  return aggregateShopifyOrders(
    orders,
    timeZone,
    range,
    process.env.SHOPIFY_INCLUDE_TEST_ORDERS === "true",
  );
}
