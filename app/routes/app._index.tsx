/**
 * Embedded Overview inside Shopify admin. Same dashboard as /demo, but the
 * layout is saved per shop in the database so it follows the merchant across
 * devices and browsers.
 */
import { useCallback, useRef } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
  ShouldRevalidateFunction,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import gridStyles from "react-grid-layout/css/styles.css?url";
import resizableStyles from "react-resizable/css/styles.css?url";
import dashboardStyles from "../features/dashboard/dashboard.css?url";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { Dashboard } from "../features/dashboard/Dashboard";
import { loadDashboard } from "../features/dashboard/data.server";
import { refreshIfStale } from "../lib/sync.server";
import { parseSaved, type SavedDashboard } from "../features/dashboard/layout";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: gridStyles },
  { rel: "stylesheet", href: resizableStyles },
  { rel: "stylesheet", href: dashboardStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await refreshIfStale(session.shop);
  const [dashboard, stored] = await Promise.all([
    loadDashboard(request, session.shop),
    prisma.dashboardLayout.findUnique({ where: { shop: session.shop } }),
  ]);
  let saved: SavedDashboard | null = null;
  if (stored) {
    try {
      saved = parseSaved(JSON.parse(stored.data));
    } catch {
      saved = null;
    }
  }
  return { ...dashboard, saved };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  let saved: SavedDashboard | null = null;
  try {
    saved = parseSaved(JSON.parse(String(form.get("layout") ?? "")));
  } catch {
    saved = null;
  }
  if (!saved) return { ok: false };
  const data = JSON.stringify(saved);
  await prisma.dashboardLayout.upsert({
    where: { shop: session.shop },
    create: { shop: session.shop, data },
    update: { data },
  });
  return { ok: true };
};

export default function Index() {
  const { data, days, saved } = useLoaderData<typeof loader>();
  const fetcher = useFetcher();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Debounce saves so a drag doesn't send a request per pixel.
  const onSave = useCallback(
    (next: SavedDashboard) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        fetcher.submit({ layout: JSON.stringify(next) }, { method: "post" });
      }, 600);
    },
    [fetcher],
  );

  return (
    <div className="pb-root">
      <Dashboard data={data} days={days} initialSaved={saved} onSave={onSave} />
    </div>
  );
}

// Saving the layout must not reload dashboard data.
export const shouldRevalidate: ShouldRevalidateFunction = ({
  formMethod,
  defaultShouldRevalidate,
}) => (formMethod === "POST" ? false : defaultShouldRevalidate);

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
