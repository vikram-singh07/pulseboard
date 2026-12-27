export type ValueFormat = "currency" | "number" | "percent" | "ratio";

const LOCALE = "en-IN";

export function formatValue(
  value: number | null,
  format: ValueFormat,
  currency = "INR",
  compact = true,
): string {
  if (value === null || !Number.isFinite(value)) return "–";
  switch (format) {
    case "currency":
      return new Intl.NumberFormat(LOCALE, {
        style: "currency",
        currency,
        notation: compact && Math.abs(value) >= 10_000 ? "compact" : "standard",
        maximumFractionDigits:
          Math.abs(value) < 100 ? 2 : compact && Math.abs(value) >= 10_000 ? 1 : 0,
      }).format(value);
    case "percent":
      return new Intl.NumberFormat(LOCALE, {
        style: "percent",
        maximumFractionDigits: 2,
      }).format(value);
    case "ratio":
      return `${value.toFixed(2)}x`;
    default:
      return new Intl.NumberFormat(LOCALE, {
        notation: compact && Math.abs(value) >= 100_000 ? "compact" : "standard",
        maximumFractionDigits: 1,
      }).format(value);
  }
}

/** Relative change versus the previous period, or null when not comparable. */
export function change(value: number | null, previous: number | null) {
  if (value === null || previous === null || previous === 0) return null;
  return (value - previous) / Math.abs(previous);
}

export function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}
