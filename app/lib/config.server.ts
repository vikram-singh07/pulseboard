/**
 * Provider settings from environment variables. Nothing secret lives in code.
 * A provider whose settings are missing shows "Not set up" on the Connections page.
 */

export function appUrl(): string {
  return (process.env.SHOPIFY_APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function callbackUrl(provider: "google" | "meta"): string {
  return `${appUrl()}/connect/${provider}/callback`;
}

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  adsDeveloperToken: string | null;
  adsLoginCustomerId: string | null;
  adsApiVersion: string;
}

export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    adsDeveloperToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN || null,
    adsLoginCustomerId: process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, "") || null,
    // Google retires versions about yearly: check the current one before launch.
    adsApiVersion: process.env.GOOGLE_ADS_API_VERSION || "v22",
  };
}

export interface MetaConfig {
  appId: string;
  appSecret: string;
  apiVersion: string;
}

export function metaConfig(): MetaConfig | null {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) return null;
  return { appId, appSecret, apiVersion: process.env.META_API_VERSION || "v25.0" };
}

export function encryptionConfigured(): boolean {
  return Boolean(process.env.TOKEN_ENCRYPTION_KEY);
}
