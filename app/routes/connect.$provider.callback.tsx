/**
 * OAuth callback for Google and Meta. Runs in the pop-up window, outside
 * Shopify admin, so the single-use `state` is what ties it to a shop.
 * Ends with a tiny page that tells the Connections page to refresh, then closes.
 */
import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { consumeState } from "../lib/oauth-state.server";
import { encrypt } from "../lib/crypto.server";
import { appUrl } from "../lib/config.server";
import { syncAccount, syncInBackground } from "../lib/sync.server";
import { exchangeGoogleCode, listGa4Properties, listGoogleAdsCustomers } from "../connectors/google.server";
import { exchangeMetaCode, listMetaAdAccounts } from "../connectors/meta.server";
import type { AccountInfo } from "../connectors/types";

const PROVIDERS = ["google", "meta"] as const;
type Provider = (typeof PROVIDERS)[number];

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, message: string, ok: boolean) {
  const origin = new URL(appUrl()).origin;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f1f2f4;color:#1a1c1f}
main{max-width:420px;padding:24px;background:#fff;border-radius:14px;box-shadow:0 1px 3px rgb(16 24 40/.1);text-align:center}
h1{font-size:18px;margin:0 0 8px}p{margin:0 0 16px;color:#4a525c;font-size:14px}button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid #d0d4d9;background:#fff;cursor:pointer}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<button type="button" onclick="window.close()">Close window</button></main>
<script>
  try { window.opener && window.opener.postMessage({ type: "pulseboard:connection", ok: ${ok} }, ${JSON.stringify(origin)}); } catch (e) {}
  ${ok ? "setTimeout(function(){ window.close(); }, 1200);" : ""}
</script></body></html>`;
  return new Response(html, {
    status: ok ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function saveAccounts(shop: string, connectionId: string, accounts: AccountInfo[]) {
  const countBySource = new Map<string, number>();
  for (const a of accounts) countBySource.set(a.source, (countBySource.get(a.source) ?? 0) + 1);

  const saved = [];
  for (const a of accounts) {
    // Turn on automatically only when it's the only account of its kind;
    // otherwise the merchant picks on the Connections page.
    const onlyOne = countBySource.get(a.source) === 1;
    saved.push(
      await prisma.connectedAccount.upsert({
        where: { shop_source_externalId: { shop, source: a.source, externalId: a.externalId } },
        create: {
          shop,
          source: a.source,
          externalId: a.externalId,
          name: a.name,
          currency: a.currency ?? null,
          timeZone: a.timeZone ?? null,
          enabled: onlyOne,
          connectionId,
        },
        update: {
          name: a.name,
          currency: a.currency ?? null,
          timeZone: a.timeZone ?? null,
          connectionId,
        },
      }),
    );
  }
  return saved;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const provider = params.provider as Provider;
  if (!PROVIDERS.includes(provider)) return page("Unknown connection", "This sign-in link is not valid.", false);

  const url = new URL(request.url);
  const shop = await consumeState(url.searchParams.get("state"), provider);
  if (!shop) {
    return page("Sign-in expired", "Please close this window and click Connect again.", false);
  }
  if (url.searchParams.get("error")) {
    return page("Not connected", "Sign-in was cancelled. You can try again any time.", false);
  }
  const code = url.searchParams.get("code");
  if (!code) return page("Not connected", "The provider did not return a sign-in code.", false);

  try {
    let connectionData: {
      encryptedAccessToken: string;
      encryptedRefreshToken?: string;
      tokenExpiresAt: Date | null;
      scopes: string;
      connectedBy: string | null;
    };
    let listAccounts: () => Promise<AccountInfo[]>;

    if (provider === "google") {
      const tokens = await exchangeGoogleCode(code);
      connectionData = {
        encryptedAccessToken: encrypt(tokens.accessToken),
        // Google omits the refresh token on some re-consents: keep the stored one then.
        ...(tokens.refreshToken ? { encryptedRefreshToken: encrypt(tokens.refreshToken) } : {}),
        tokenExpiresAt: tokens.expiresAt,
        scopes: tokens.scopes,
        connectedBy: tokens.email,
      };
      listAccounts = async () => [
        ...(await listGa4Properties(tokens.accessToken)),
        ...(await listGoogleAdsCustomers(tokens.accessToken)),
      ];
    } else {
      const tokens = await exchangeMetaCode(code);
      connectionData = {
        encryptedAccessToken: encrypt(tokens.accessToken),
        tokenExpiresAt: tokens.expiresAt,
        scopes: "ads_read,business_management",
        connectedBy: tokens.name,
      };
      listAccounts = () => listMetaAdAccounts(tokens.accessToken);
    }

    const connection = await prisma.connection.upsert({
      where: { shop_provider: { shop, provider } },
      create: { shop, provider, ...connectionData, encryptedAccessToken: connectionData.encryptedAccessToken },
      update: { ...connectionData, status: "active", lastError: null },
    });

    const accounts = await saveAccounts(shop, connection.id, await listAccounts());
    const enabled = accounts.filter((a) => a.enabled);
    syncInBackground(async () => {
      for (const a of enabled) await syncAccount(a.id);
    });

    const label = provider === "google" ? "Google" : "Meta";
    const message =
      accounts.length === 0
        ? `${label} is connected, but no accounts were found for this sign-in.`
        : enabled.length === accounts.length
          ? `${label} is connected. Importing your data now.`
          : `${label} is connected. Choose which accounts to include on the Connections page.`;
    return page("Connected", message, true);
  } catch (error) {
    console.error("[pulseboard] connect failed", error);
    return page(
      "Could not connect",
      error instanceof Error ? error.message : "Something went wrong. Please try again.",
      false,
    );
  }
};
