/**
 * Public demo: the full dashboard on sample data, outside Shopify admin.
 * Used for the portfolio link and for previewing without a store login.
 * The layout is remembered in this browser (localStorage).
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { LinksFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import gridStyles from "react-grid-layout/css/styles.css?url";
import resizableStyles from "react-resizable/css/styles.css?url";
import dashboardStyles from "../features/dashboard/dashboard.css?url";
import { Dashboard } from "../features/dashboard/Dashboard";
import { loadDashboard } from "../features/dashboard/data.server";
import { parseSaved, type SavedDashboard } from "../features/dashboard/layout";

const STORAGE_KEY = "pulseboard:demo:layout:v1";

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Follow saves from other tabs of the demo. */
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

export const meta: MetaFunction = () => [
  { title: "Pulseboard demo · Marketing analytics (sample data)" },
  {
    name: "description",
    content:
      "Shopify, Meta Ads, Google Ads and GA4 in one board. Demo running on sample data.",
  },
];

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: gridStyles },
  { rel: "stylesheet", href: resizableStyles },
  { rel: "stylesheet", href: dashboardStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) =>
  loadDashboard(request, null);

export default function Demo() {
  const { data, days } = useLoaderData<typeof loader>();
  // Read the saved layout from this browser; null on the server.
  const raw = useSyncExternalStore(subscribe, readStorage, () => null);
  const saved = useMemo<SavedDashboard | null>(() => {
    if (!raw) return null;
    try {
      return parseSaved(JSON.parse(raw));
    } catch {
      return null; // Unreadable save: the default layout is used.
    }
  }, [raw]);

  const onSave = useCallback((next: SavedDashboard) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the layout still works for this visit.
    }
  }, []);

  return (
    <div className="pb-root">
      <Dashboard data={data} days={days} initialSaved={saved} onSave={onSave} />
    </div>
  );
}
