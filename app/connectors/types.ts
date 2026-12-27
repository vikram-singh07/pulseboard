import type { DateRange, MetricRow, SourceId } from "../features/dashboard/types";

/** An account a person can pick on the Connections page. */
export interface AccountInfo {
  source: SourceId;
  externalId: string;
  name: string;
  currency?: string | null;
  timeZone?: string | null;
}

/** What a connector needs to pull one account's numbers. */
export interface SyncTarget {
  shop: string;
  externalId: string;
  timeZone: string | null;
  accessToken: string;
}

export interface SourceConnector {
  source: SourceId;
  fetchDaily(target: SyncTarget, range: DateRange): Promise<MetricRow[]>;
}

/** The grant was revoked or expired: the merchant must connect again. */
export class ReconnectRequired extends Error {
  constructor(message = "Access was revoked or expired. Reconnect to resume syncing.") {
    super(message);
    this.name = "ReconnectRequired";
  }
}

/** A provider call failed. `retryable` marks rate limits and server errors. */
export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
