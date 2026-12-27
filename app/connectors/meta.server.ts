/**
 * Meta connector: Facebook Login for the ads_read permission, then the
 * Marketing API Insights endpoint. Every call carries appsecret_proof, so a
 * leaked token alone can't be used from another app.
 */
import { createHmac } from "node:crypto";
import { callbackUrl, metaConfig, type MetaConfig } from "../lib/config.server";
import type { DateRange, MetricRow } from "../features/dashboard/types";
import { parseMetaInsights, type MetaInsightRow } from "./parse";
import { ProviderError, ReconnectRequired, type AccountInfo } from "./types";

export const META_SCOPES = ["ads_read", "business_management"];

function requireConfig(): MetaConfig {
  const config = metaConfig();
  if (!config) throw new ProviderError("Meta is not set up: add META_APP_ID and META_APP_SECRET.");
  return config;
}

const graph = (config: MetaConfig) => `https://graph.facebook.com/${config.apiVersion}`;

function proof(config: MetaConfig, token: string) {
  return createHmac("sha256", config.appSecret).update(token).digest("hex");
}

interface MetaError {
  error?: { message: string; code: number; error_subcode?: number };
}

async function metaFetch<T>(url: string, token?: string): Promise<T> {
  const config = requireConfig();
  const u = new URL(url);
  if (token) {
    u.searchParams.set("access_token", token);
    u.searchParams.set("appsecret_proof", proof(config, token));
  }
  const response = await fetch(u);
  const body = (await response.json()) as T & MetaError;
  if (!response.ok || body.error) {
    const err = body.error;
    // 190 = invalid/expired token; 102 = session invalid.
    if (err && (err.code === 190 || err.code === 102)) throw new ReconnectRequired();
    // 4, 17, 80004 = rate limited; 1 and 2 = temporary server problems.
    const retryable = err ? [1, 2, 4, 17, 80004].includes(err.code) : response.status >= 500;
    throw new ProviderError(`Meta API: ${err?.message ?? response.status}`, retryable);
  }
  return body;
}

/* ---------- OAuth ---------- */

export function metaAuthUrl(state: string): string {
  const config = requireConfig();
  const url = new URL(`https://www.facebook.com/${config.apiVersion}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: callbackUrl("meta"),
    response_type: "code",
    scope: META_SCOPES.join(","),
    state,
  }).toString();
  return url.toString();
}

export interface MetaTokens {
  accessToken: string;
  expiresAt: Date | null;
  name: string | null;
}

/** Code → short-lived token → long-lived token (about 60 days). */
export async function exchangeMetaCode(code: string): Promise<MetaTokens> {
  const config = requireConfig();
  const short = await metaFetch<{ access_token: string }>(
    `${graph(config)}/oauth/access_token?${new URLSearchParams({
      client_id: config.appId,
      client_secret: config.appSecret,
      redirect_uri: callbackUrl("meta"),
      code,
    })}`,
  );
  const long = await metaFetch<{ access_token: string; expires_in?: number }>(
    `${graph(config)}/oauth/access_token?${new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: config.appId,
      client_secret: config.appSecret,
      fb_exchange_token: short.access_token,
    })}`,
  );
  const me = await metaFetch<{ name?: string }>(`${graph(config)}/me?fields=name`, long.access_token).catch(
    () => ({ name: undefined }),
  );
  return {
    accessToken: long.access_token,
    expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
    name: me.name ?? null,
  };
}

export async function revokeMetaToken(token: string) {
  const config = requireConfig();
  const u = new URL(`${graph(config)}/me/permissions`);
  u.searchParams.set("access_token", token);
  u.searchParams.set("appsecret_proof", proof(config, token));
  await fetch(u, { method: "DELETE" }).catch(() => undefined); // best effort
}

/* ---------- Accounts ---------- */

export async function listMetaAdAccounts(token: string): Promise<AccountInfo[]> {
  const config = requireConfig();
  const accounts: AccountInfo[] = [];
  let next: string | undefined =
    `${graph(config)}/me/adaccounts?fields=account_id,name,currency,timezone_name,account_status&limit=100`;
  while (next) {
    const page: {
      data: Array<{ account_id: string; name: string; currency?: string; timezone_name?: string }>;
      paging?: { next?: string };
    } = await metaFetch(next, token);
    for (const a of page.data) {
      accounts.push({
        source: "meta",
        externalId: `act_${a.account_id}`,
        name: a.name,
        currency: a.currency ?? null,
        timeZone: a.timezone_name ?? null,
      });
    }
    // `next` already carries the token; strip it so metaFetch adds token + proof once.
    next = page.paging?.next ? stripToken(page.paging.next) : undefined;
  }
  return accounts;
}

function stripToken(url: string) {
  const u = new URL(url);
  u.searchParams.delete("access_token");
  u.searchParams.delete("appsecret_proof");
  return u.toString();
}

/* ---------- Daily metrics ---------- */

export async function fetchMetaDaily(
  token: string,
  adAccountId: string,
  range: DateRange,
): Promise<MetricRow[]> {
  const config = requireConfig();
  const rows: MetaInsightRow[] = [];
  const params = new URLSearchParams({
    level: "account",
    time_increment: "1",
    time_range: JSON.stringify({ since: range.start, until: range.end }),
    fields: "spend,impressions,clicks,actions,action_values",
    limit: "500",
  });
  let next: string | undefined = `${graph(config)}/${adAccountId}/insights?${params}`;
  while (next) {
    const page: { data: MetaInsightRow[]; paging?: { next?: string } } = await metaFetch(next, token);
    rows.push(...page.data);
    next = page.paging?.next ? stripToken(page.paging.next) : undefined;
  }
  return parseMetaInsights(rows);
}
