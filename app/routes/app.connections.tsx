/**
 * Connections: where a merchant links Google (GA4 + Google Ads) and Meta,
 * picks which accounts to include, syncs and disconnects.
 * Tokens never reach this page; the loader returns status and names only.
 */
import { useEffect, useRef } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import dashboardStyles from "../features/dashboard/dashboard.css?url";
import connectionStyles from "../features/connections/connections.css?url";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { encryptionConfigured, googleConfig, metaConfig } from "../lib/config.server";
import { createState } from "../lib/oauth-state.server";
import { decrypt } from "../lib/crypto.server";
import { ensureShopifyAccount, syncAccount, syncInBackground, syncShop } from "../lib/sync.server";
import { googleAuthUrl, revokeGoogleToken } from "../connectors/google.server";
import { metaAuthUrl, revokeMetaToken } from "../connectors/meta.server";
import { SOURCE_LABELS, type SourceId } from "../features/dashboard/types";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: dashboardStyles },
  { rel: "stylesheet", href: connectionStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  let shopifyError: string | null = null;
  try {
    const account = await ensureShopifyAccount(shop);
    const runs = await prisma.syncRun.count({ where: { accountId: account.id } });
    if (runs === 0) syncInBackground(() => syncAccount(account.id));
  } catch (error) {
    shopifyError = error instanceof Error ? error.message : String(error);
  }

  const [connections, accounts] = await Promise.all([
    prisma.connection.findMany({
      where: { shop },
      select: { id: true, provider: true, status: true, connectedBy: true, lastError: true, tokenExpiresAt: true },
    }),
    prisma.connectedAccount.findMany({
      where: { shop },
      orderBy: [{ source: "asc" }, { name: "asc" }],
      include: { syncRuns: { orderBy: { startedAt: "desc" }, take: 1 } },
    }),
  ]);

  const google = googleConfig();
  return {
    shopifyError,
    setup: {
      encryption: encryptionConfigured(),
      google: Boolean(google),
      googleAds: Boolean(google?.adsDeveloperToken),
      meta: Boolean(metaConfig()),
    },
    connections: connections.map((c) => ({ ...c, tokenExpiresAt: c.tokenExpiresAt?.toISOString() ?? null })),
    accounts: accounts.map((a) => {
      const run = a.syncRuns[0];
      return {
        id: a.id,
        source: a.source as SourceId,
        name: a.name,
        externalId: a.externalId,
        currency: a.currency,
        enabled: a.enabled,
        connectionId: a.connectionId,
        lastRun: run
          ? {
              status: run.status,
              finishedAt: run.finishedAt?.toISOString() ?? null,
              rows: run.rowsWritten,
              error: run.error,
            }
          : null,
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get("intent"));

  switch (intent) {
    case "connect": {
      const provider = String(form.get("provider"));
      if (!encryptionConfigured()) return { error: "Set TOKEN_ENCRYPTION_KEY before connecting accounts." };
      if (provider === "google" && googleConfig()) {
        return { authUrl: googleAuthUrl(await createState(shop, "google")) };
      }
      if (provider === "meta" && metaConfig()) {
        return { authUrl: metaAuthUrl(await createState(shop, "meta")) };
      }
      return { error: "This connection is not set up yet." };
    }
    case "sync": {
      const accountId = form.get("accountId");
      if (accountId) {
        const account = await prisma.connectedAccount.findFirst({ where: { id: String(accountId), shop } });
        if (account) syncInBackground(() => syncAccount(account.id));
      } else {
        syncInBackground(() => syncShop(shop));
      }
      return { ok: true };
    }
    case "toggle": {
      const account = await prisma.connectedAccount.findFirst({
        where: { id: String(form.get("accountId")), shop },
      });
      if (!account) return { error: "Account not found." };
      const enabled = form.get("enabled") === "true";
      await prisma.connectedAccount.update({ where: { id: account.id }, data: { enabled } });
      if (enabled) syncInBackground(() => syncAccount(account.id));
      return { ok: true };
    }
    case "disconnect": {
      const connection = await prisma.connection.findFirst({
        where: { shop, provider: String(form.get("provider")) },
      });
      if (!connection) return { ok: true };
      // Revoke at the provider (best effort), then delete tokens, accounts and synced numbers.
      try {
        const token = decrypt(connection.encryptedRefreshToken ?? connection.encryptedAccessToken);
        if (connection.provider === "google") await revokeGoogleToken(token);
        if (connection.provider === "meta") await revokeMetaToken(token);
      } catch (error) {
        console.warn("[pulseboard] revoke failed", error);
      }
      await prisma.connection.delete({ where: { id: connection.id } });
      return { ok: true };
    }
    default:
      return { error: "Unknown action." };
  }
};

/* ---------------- UI ---------------- */

type Data = ReturnType<typeof useLoaderData<typeof loader>>;
type Account = Data["accounts"][number];

export default function Connections() {
  const data = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();

  // Refresh when the sign-in pop-up reports back.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "pulseboard:connection") revalidator.revalidate();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [revalidator]);

  // While anything is syncing, refresh every few seconds.
  const syncing = data.accounts.some((a) => a.lastRun?.status === "running");
  useEffect(() => {
    if (!syncing) return;
    const timer = setInterval(() => revalidator.revalidate(), 4000);
    return () => clearInterval(timer);
  }, [syncing, revalidator]);

  const google = data.connections.find((c) => c.provider === "google");
  const meta = data.connections.find((c) => c.provider === "meta");
  const shopifyAccount = data.accounts.find((a) => a.source === "shopify");

  return (
    <div className="pb-root">
      <div className="pb-dashboard pb-connections">
        <header className="pb-connections__header">
          <h1 className="pb-heading">Connections</h1>
          <p className="pb-connections__intro">
            Connect your channels once. Pulseboard imports the last 90 days, then keeps the last 30 days
            fresh so late conversions and refunds are counted. Read-only access: nothing is changed in
            your store or ad accounts.
          </p>
        </header>

        {!data.setup.encryption && (
          <p className="pb-warning" role="note">
            Developer setup: add <code>TOKEN_ENCRYPTION_KEY</code> to <code>.env</code> before connecting Google or
            Meta. Tokens are stored encrypted with it.
          </p>
        )}

        <div className="pb-cards">
          <ChannelCard
            title="Shopify"
            subtitle="Orders, revenue and products from this store"
            status={
              data.shopifyError ? "error" : shopifyAccount?.lastRun?.status === "success" ? "active" : "pending"
            }
            detail={data.shopifyError ?? "Connected when the app was installed."}
            accounts={shopifyAccount ? [shopifyAccount] : []}
            showToggles={false}
          />

          <ChannelCard
            title="Google"
            subtitle={`Google Analytics 4${data.setup.googleAds ? " and Google Ads" : ""}`}
            provider="google"
            configured={data.setup.google && data.setup.encryption}
            notConfiguredText="Developer setup: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (and GOOGLE_ADS_DEVELOPER_TOKEN for Ads) to .env."
            connection={google}
            accounts={data.accounts.filter((a) => a.source === "ga4" || a.source === "google_ads")}
          />

          <ChannelCard
            title="Meta Ads"
            subtitle="Facebook and Instagram ad spend, clicks and purchases"
            provider="meta"
            configured={data.setup.meta && data.setup.encryption}
            notConfiguredText="Developer setup: add META_APP_ID and META_APP_SECRET to .env."
            connection={meta}
            accounts={data.accounts.filter((a) => a.source === "meta")}
          />
        </div>
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = {
  active: "Connected",
  pending: "Importing…",
  needs_reconnect: "Needs reconnect",
  error: "Error",
  not_connected: "Not connected",
};

function ChannelCard({
  title,
  subtitle,
  provider,
  configured = true,
  notConfiguredText,
  connection,
  accounts,
  status,
  detail,
  showToggles = true,
}: {
  title: string;
  subtitle: string;
  provider?: "google" | "meta";
  configured?: boolean;
  notConfiguredText?: string;
  connection?: Data["connections"][number];
  accounts: Account[];
  status?: string;
  detail?: string;
  showToggles?: boolean;
}) {
  const fetcher = useFetcher<{ authUrl?: string; error?: string; ok?: boolean }>();
  const popup = useRef<Window | null>(null);

  // Open the sign-in window from the click (so pop-up blockers allow it), then point it at the provider.
  useEffect(() => {
    const url = fetcher.data?.authUrl;
    if (!url) return;
    if (popup.current && !popup.current.closed) popup.current.location.href = url;
    else window.open(url, "pulseboard-connect", "width=520,height=720");
  }, [fetcher.data]);

  const connect = () => {
    popup.current = window.open("", "pulseboard-connect", "width=520,height=720");
    fetcher.submit({ intent: "connect", provider: provider! }, { method: "post" });
  };

  const effectiveStatus = status ?? (connection ? connection.status : "not_connected");
  const titleId = `pb-card-${title.replace(/\W+/g, "-").toLowerCase()}`;

  return (
    <section className="pb-card" aria-labelledby={titleId}>
      <header className="pb-card__header">
        <div>
          <h2 id={titleId} className="pb-card__title">{title}</h2>
          <p className="pb-card__subtitle">{subtitle}</p>
        </div>
        <span className={`pb-status pb-status--${effectiveStatus}`}>{STATUS_TEXT[effectiveStatus] ?? effectiveStatus}</span>
      </header>

      {detail && <p className="pb-card__detail">{detail}</p>}
      {connection?.connectedBy && <p className="pb-card__detail">Signed in as {connection.connectedBy}</p>}
      {connection?.lastError && connection.status !== "active" && (
        <p className="pb-card__error" role="alert">{connection.lastError}</p>
      )}
      {fetcher.data?.error && <p className="pb-card__error" role="alert">{fetcher.data.error}</p>}
      {!configured && notConfiguredText && <p className="pb-card__detail pb-card__detail--muted">{notConfiguredText}</p>}

      {accounts.length > 0 && (
        <ul className="pb-accounts" aria-label={`${title} accounts`}>
          {accounts.map((a) => (
            <AccountRow key={a.id} account={a} showToggle={showToggles} />
          ))}
        </ul>
      )}

      <div className="pb-card__actions">
        {provider && configured && (!connection || connection.status === "needs_reconnect") && (
          <button type="button" className="pb-button pb-button--primary" onClick={connect} disabled={fetcher.state !== "idle"}>
            {connection ? "Reconnect" : `Connect ${title}`}
          </button>
        )}
        {accounts.some((a) => a.enabled) && (
          <fetcher.Form method="post">
            <input type="hidden" name="intent" value="sync" />
            {!provider && accounts[0] && <input type="hidden" name="accountId" value={accounts[0].id} />}
            <button type="submit" className="pb-button">Sync now</button>
          </fetcher.Form>
        )}
        {provider && connection && (
          <fetcher.Form
            method="post"
            onSubmit={(e) => {
              if (!window.confirm(`Disconnect ${title}? Its synced numbers will be deleted.`)) e.preventDefault();
            }}
          >
            <input type="hidden" name="intent" value="disconnect" />
            <input type="hidden" name="provider" value={provider} />
            <button type="submit" className="pb-button pb-button--danger">Disconnect</button>
          </fetcher.Form>
        )}
      </div>
    </section>
  );
}

function AccountRow({ account, showToggle }: { account: Account; showToggle: boolean }) {
  const fetcher = useFetcher();
  const pendingEnabled = fetcher.formData ? fetcher.formData.get("enabled") === "true" : account.enabled;
  const run = account.lastRun;
  const runText = !run
    ? account.enabled ? "Waiting to import" : "Not included"
    : run.status === "running"
      ? "Syncing…"
      : run.status === "error"
        ? `Last sync failed: ${run.error ?? "unknown error"}`
        : `Synced ${run.finishedAt ? new Date(run.finishedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""} · ${run.rows} rows`;

  return (
    <li className="pb-account">
      <div className="pb-account__info">
        <p className="pb-account__name">
          <span className="pb-account__source">{SOURCE_LABELS[account.source]}</span> {account.name}
          {account.currency && <span className="pb-account__meta"> · {account.currency}</span>}
        </p>
        <p className={`pb-account__run ${run?.status === "error" ? "pb-account__run--error" : ""}`}>{runText}</p>
      </div>
      {showToggle && (
        <label className="pb-switch">
          <input
            type="checkbox"
            checked={pendingEnabled}
            onChange={(e) =>
              fetcher.submit(
                { intent: "toggle", accountId: account.id, enabled: String(e.currentTarget.checked) },
                { method: "post" },
              )
            }
          />
          <span>Include</span>
        </label>
      )}
    </li>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
