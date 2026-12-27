# Pulseboard

A marketing analytics dashboard for Shopify brands. It brings **Shopify**, **Meta Ads**, **Google Ads** and **Google Analytics 4** together in one Overview. Pick widgets from a library, drag and resize them, and see blended numbers such as total ad spend and **blended ROAS (Shopify revenue ÷ total ad spend)** next to what each platform claims.

It runs as an embedded Shopify app, built on Shopify's React Router app template. A public `/demo` page shows the same dashboard on sample data.

> **Status:** early version. The dashboard runs on sample data. The code to connect Shopify, Google (GA4 + Google Ads) and Meta is written, but it has not been tested with real accounts yet. Any source that is not connected and synced shows **sample data**, and the badge names which ones.

## How this was made

I chose the idea, the scope and the approach. The code was written with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent, starting from Shopify's React Router app template. I am using the project to learn how a Shopify app fits together.

## What works now

- **Widget library:** 19 widgets in 4 groups (Store, Traffic, Ads, Blended). Add or remove any of them.
- **Overview grid:** drag and resize in "Edit layout" mode.
  - Separate layouts for desktop (12 columns), tablet (8), small tablet (4) and phone (2).
  - Saved per shop in the database inside Shopify admin, and in the browser on `/demo`.
- **Filters:** 7, 14, 30 or 90 days, compared with the previous period, plus an on/off toggle for each source. Filters are plain links, so they work before JavaScript loads and can be shared.
- **Blended metrics:** MER (blended ROAS), blended CAC, conversion rate (Shopify orders ÷ GA4 sessions), and cross-platform CTR, CPC and CPM. Ratios are always recalculated from totals, never averaged.
- **Per-source breakdown:** spend, CTR, CPC, purchases and platform ROAS for each ad platform, with a note that platforms double-count sales.

## Connecting channels

The **Connections** page (`/app/connections`) has one card per channel.

- **Shopify:** connected by installing the app. Orders are imported automatically: revenue is the current subtotal after discounts and refunds; cancelled orders and test orders are excluded.
- **Google:** one sign-in covers GA4 and Google Ads. GA4 brings sessions by channel; Google Ads brings spend, clicks, impressions and conversions.
- **Meta Ads:** Facebook sign-in with `ads_read` brings spend, clicks, impressions, purchases and purchase value.

How a connection works:

1. **Connect** opens the provider's sign-in in a pop-up. Google and Meta won't show sign-in inside Shopify admin.
2. The callback checks a single-use `state`, swaps the code for tokens and stores them **encrypted** (AES-256-GCM). Tokens never reach the browser.
3. Accounts are listed. If there is only one of a kind it is switched on; otherwise the merchant ticks which to include.
4. A 90-day import runs. After that, opening the dashboard re-syncs the last 30 days of any source older than 6 hours, so late conversions and refunds are counted. **Sync now** runs it on demand.
5. **Disconnect** revokes access at the provider and deletes the tokens, accounts and synced numbers. Uninstalling the app deletes everything for the shop.

Setup: copy `.env.example` to `.env` and fill in the keys. Each one is explained there: the encryption key, the Google OAuth client and Ads developer token, and the Meta app. Add `<app URL>/connect/google/callback` and `<app URL>/connect/meta/callback` as redirect URIs in Google Cloud and in the Meta app.

## Run it

Requires Node 22.12+.

```bash
npm install
npx prisma migrate deploy   # creates the local SQLite tables
```

**Public demo (no Shopify login needed):**

```bash
npm run demo
# open http://localhost:3000/demo
```

**Inside Shopify admin** (needs your Shopify Partner / Dev Dashboard login and a dev store):

```bash
npm run config:link   # link to your own app; fills client_id
npm run dev           # opens a tunnel and installs on your dev store
```

## How it's built

```
app/features/dashboard/
  types.ts        MetricRow + DataSource interface (the connector contract)
  sample-data.ts  Sample connectors (deterministic INR data for a D2C brand)
  metrics.ts      All formulas: totals, blended ROAS, CAC, CTR/CPC, breakdowns
  data.server.ts  Reads filters from the URL, picks connectors per shop
  widgets.tsx     The widget library (one entry per widget)
  layout.ts       Per-breakpoint layouts, add/remove, safe parsing of saves
  Dashboard.tsx   Toolbar, filters, grid (react-grid-layout v2), library dialog
  db-source.server.ts  Reads synced DailyMetric rows (replaces samples per source)
app/connectors/
  parse.ts        Pure parsers: Shopify orders, GA4, Google Ads, Meta → MetricRows (unit-tested)
  shopify.server.ts / google.server.ts / meta.server.ts   OAuth, account lists, daily fetches
app/lib/
  crypto.server.ts       Token encryption
  oauth-state.server.ts  Single-use OAuth state
  sync.server.ts         Sync an account: fetch, replace the date range, record the run
app/routes/
  app._index.tsx         Embedded Overview (saves layout to the DashboardLayout table)
  app.connections.tsx    Connections page
  connect.$provider.callback.tsx   OAuth callback (runs in the pop-up)
  demo.tsx               Public demo (saves layout to localStorage)
```

Database (Prisma): `Connection` (encrypted tokens), `ConnectedAccount`, `DailyMetric` (unique per account, day, metric and dimension), `SyncRun`, `OAuthState`.

**Design rules:**

1. **Connectors only produce `MetricRow`s:** one number per metric, source and day, optionally split by channel or product. Widgets never call an API.
2. **Real connectors sync into the database on a schedule, and the dashboard reads stored rows.** It stays fast and never hits API rate limits while someone is looking at it.
3. **Every blended formula lives in `metrics.ts`,** so every widget agrees on the numbers.
4. **Secrets live only in environment variables** (see `.env.example`).

**Stack:** React Router 7, TypeScript, Shopify App Bridge / Polaris, react-grid-layout v2, Recharts, Prisma (SQLite locally, Postgres planned for production).

## Tests

```bash
npm test     # 27 tests: encryption, all four parsers, metric formulas, layouts, database read path
```

## Next steps

- [ ] Test each connector end to end with real accounts (needs your own keys in `.env`).
- [ ] Scheduled worker (pg-boss on Postgres) for nightly and hourly syncs; move from SQLite to Postgres.
- [ ] Shopify: Bulk Operations for large backfills; order webhooks; new vs returning customers (needs `read_customers` + protected customer data).
- [ ] Google Ads client accounts under a manager (MCC) account.
- [ ] Currency conversion when an ad account bills in a different currency (a warning shows today).
- [ ] Keyboard alternative for moving widgets; mandatory privacy webhooks and Meta data-deletion callback; deploy.

`TEMPLATE-README.md` is Shopify's original template README, kept for reference.
