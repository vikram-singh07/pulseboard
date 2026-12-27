/**
 * Google connector: one sign-in covers GA4 (Analytics Data + Admin APIs) and
 * Google Ads. Plain fetch against the documented REST endpoints, so there is
 * no extra SDK dependency.
 */
import { callbackUrl, googleConfig, type GoogleConfig } from "../lib/config.server";
import type { DateRange, MetricRow } from "../features/dashboard/types";
import { parseGa4Sessions, parseGoogleAdsStream, type AdsStreamResponse, type Ga4Report } from "./parse";
import { ProviderError, ReconnectRequired, type AccountInfo } from "./types";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/adwords",
];

function requireConfig(): GoogleConfig {
  const config = googleConfig();
  if (!config) throw new ProviderError("Google is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  return config;
}

/* ---------- OAuth ---------- */

export function googleAuthUrl(state: string): string {
  const config = requireConfig();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callbackUrl("google"),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", // returns a refresh token
    prompt: "consent", // always return a refresh token on reconnect
    include_granted_scopes: "true",
    state,
  }).toString();
  return url.toString();
}

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string;
  email: string | null;
}

async function tokenRequest(params: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    if (body.error === "invalid_grant") throw new ReconnectRequired();
    throw new ProviderError(`Google token error: ${String(body.error_description ?? body.error)}`);
  }
  return body;
}

/** Reads the email claim from the ID token returned directly by Google's token endpoint. */
function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

export async function exchangeGoogleCode(code: string): Promise<GoogleTokens> {
  const config = requireConfig();
  const body = await tokenRequest({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: callbackUrl("google"),
    grant_type: "authorization_code",
  });
  return {
    accessToken: String(body.access_token),
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    expiresAt: new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000),
    scopes: String(body.scope ?? ""),
    email: emailFromIdToken(body.id_token),
  };
}

export async function refreshGoogleToken(refreshToken: string) {
  const config = requireConfig();
  const body = await tokenRequest({
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
  });
  return {
    accessToken: String(body.access_token),
    expiresAt: new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000),
  };
}

export async function revokeGoogleToken(token: string) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
    method: "POST",
  }).catch(() => undefined); // best effort; we delete our copy regardless
}

/* ---------- API helper ---------- */

async function googleFetch<T>(url: string, accessToken: string, init: RequestInit = {}, extraHeaders: Record<string, string> = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
  if (response.status === 401) throw new ReconnectRequired();
  if (!response.ok) {
    const text = await response.text();
    throw new ProviderError(
      `Google API ${response.status}: ${text.slice(0, 300)}`,
      response.status === 429 || response.status >= 500,
    );
  }
  return (await response.json()) as T;
}

/* ---------- Accounts ---------- */

export async function listGa4Properties(accessToken: string): Promise<AccountInfo[]> {
  const accounts: AccountInfo[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const body = await googleFetch<{
      accountSummaries?: Array<{
        displayName: string;
        propertySummaries?: Array<{ property: string; displayName: string }>;
      }>;
      nextPageToken?: string;
    }>(url.toString(), accessToken);
    for (const account of body.accountSummaries ?? []) {
      for (const p of account.propertySummaries ?? []) {
        accounts.push({
          source: "ga4",
          externalId: p.property, // "properties/123"
          name: `${p.displayName} (${account.displayName})`,
        });
      }
    }
    pageToken = body.nextPageToken;
  } while (pageToken);

  // Currency and time zone, needed to line days up with the store.
  await Promise.all(
    accounts.map(async (a) => {
      const p = await googleFetch<{ currencyCode?: string; timeZone?: string }>(
        `https://analyticsadmin.googleapis.com/v1beta/${a.externalId}`,
        accessToken,
      ).catch(() => null);
      a.currency = p?.currencyCode ?? null;
      a.timeZone = p?.timeZone ?? null;
    }),
  );
  return accounts;
}

function adsHeaders(config: GoogleConfig): Record<string, string> {
  if (!config.adsDeveloperToken) {
    throw new ProviderError("Google Ads needs GOOGLE_ADS_DEVELOPER_TOKEN.");
  }
  return {
    "developer-token": config.adsDeveloperToken,
    ...(config.adsLoginCustomerId ? { "login-customer-id": config.adsLoginCustomerId } : {}),
  };
}

export async function listGoogleAdsCustomers(accessToken: string): Promise<AccountInfo[]> {
  const config = requireConfig();
  if (!config.adsDeveloperToken) return []; // Ads not set up yet: GA4 can still work.
  const base = `https://googleads.googleapis.com/${config.adsApiVersion}`;
  const { resourceNames = [] } = await googleFetch<{ resourceNames?: string[] }>(
    `${base}/customers:listAccessibleCustomers`,
    accessToken,
    {},
    adsHeaders(config),
  );
  const accounts = await Promise.all(
    resourceNames.map(async (resource) => {
      const id = resource.replace("customers/", "");
      const body = await googleFetch<{
        results?: Array<{
          customer: { descriptiveName?: string; currencyCode?: string; timeZone?: string; manager?: boolean };
        }>;
      }>(
        `${base}/customers/${id}/googleAds:search`,
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            query:
              "SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer",
          }),
        },
        adsHeaders(config),
      ).catch(() => null);
      const c = body?.results?.[0]?.customer;
      // Manager accounts hold no metrics themselves; their clients are listed separately (next step).
      if (!c || c.manager) return null;
      return {
        source: "google_ads" as const,
        externalId: id,
        name: c.descriptiveName || `Google Ads ${id}`,
        currency: c.currencyCode ?? null,
        timeZone: c.timeZone ?? null,
      };
    }),
  );
  return accounts.filter((a): a is NonNullable<typeof a> => a !== null);
}

/* ---------- Daily metrics ---------- */

export async function fetchGa4Daily(
  accessToken: string,
  property: string,
  range: DateRange,
): Promise<MetricRow[]> {
  const report = await googleFetch<Ga4Report>(
    `https://analyticsdata.googleapis.com/v1beta/${property}:runReport`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        dateRanges: [{ startDate: range.start, endDate: range.end }],
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }],
        limit: 100000,
      }),
    },
  );
  return parseGa4Sessions(report);
}

export async function fetchGoogleAdsDaily(
  accessToken: string,
  customerId: string,
  range: DateRange,
): Promise<MetricRow[]> {
  const config = requireConfig();
  const query = `SELECT segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks,
    metrics.conversions, metrics.conversions_value
    FROM customer
    WHERE segments.date BETWEEN '${range.start}' AND '${range.end}'`;
  const batches = await googleFetch<AdsStreamResponse>(
    `https://googleads.googleapis.com/${config.adsApiVersion}/customers/${customerId}/googleAds:searchStream`,
    accessToken,
    { method: "POST", body: JSON.stringify({ query }) },
    adsHeaders(config),
  );
  return parseGoogleAdsStream(batches);
}
