/** Numeric ceilings for every typed field. They keep the totals readable and stop a pasted
 *  string of digits from turning the layout (or the maths) into nonsense. */
export type NumberLimit = { max: number; decimals: number };

/** Fields on the calculator that are stored as numeric strings. */
export type BillNumberField =
  | "units"
  | "rate"
  | "fpa"
  | "gst"
  | "duty"
  | "load"
  | "fixedPerKw"
  | "other"
  | "surcharge"
  | "qta"
  | "incomeTax"
  | "arrears"
  | "importOff"
  | "importPeak"
  | "exportOff"
  | "exportPeak"
  | "offRate"
  | "peakRate";

export const BILL_LIMITS: Record<BillNumberField, NumberLimit> = {
  units: { max: 1_000_000, decimals: 2 },
  rate: { max: 10_000, decimals: 4 },
  fpa: { max: 1_000, decimals: 4 },
  gst: { max: 100, decimals: 2 },
  duty: { max: 100, decimals: 2 },
  load: { max: 10_000, decimals: 3 },
  fixedPerKw: { max: 100_000, decimals: 2 },
  other: { max: 10_000_000, decimals: 2 },
  surcharge: { max: 1_000, decimals: 4 },
  qta: { max: 1_000, decimals: 4 },
  incomeTax: { max: 10_000_000, decimals: 2 },
  arrears: { max: 100_000_000, decimals: 2 },
  importOff: { max: 1_000_000, decimals: 2 },
  importPeak: { max: 1_000_000, decimals: 2 },
  exportOff: { max: 1_000_000, decimals: 2 },
  exportPeak: { max: 1_000_000, decimals: 2 },
  offRate: { max: 10_000, decimals: 4 },
  peakRate: { max: 10_000, decimals: 4 },
};

export const METER_LIMIT: NumberLimit = { max: 9_999_999, decimals: 2 };

export const DEVICE_LIMITS = {
  watts: { max: 100_000, decimals: 2 },
  hours: { max: 24, decimals: 2 },
} as const satisfies Record<"watts" | "hours", NumberLimit>;

/** PITC's CAPTCHA input accepts six characters; anything longer is a paste accident. */
export const CAPTCHA_MAX_LENGTH = 6;

export function maxLengthFor(limit: NumberLimit): number {
  const wholeDigits = String(Math.floor(limit.max)).length;
  return wholeDigits + (limit.decimals > 0 ? limit.decimals + 1 : 0);
}

/**
 * Keep numeric text inside a field's range while allowing a trailing decimal point.
 * Pasted digits beyond the cap snap to the cap instead of producing an unreadable number.
 */
export function clampNumberText(value: string, limit: NumberLimit): string {
  if (value === "") return "";
  const dot = value.indexOf(".");
  const whole = (dot === -1 ? value : value.slice(0, dot)).replace(/^0+(?=\d)/, "");
  const fraction =
    dot === -1
      ? null
      : value
          .slice(dot + 1)
          .replace(/\./g, "")
          .slice(0, limit.decimals);
  const text = fraction === null ? whole : `${whole}.${fraction}`;
  const n = Number(`${whole || "0"}${fraction ? `.${fraction}` : ""}`);
  if (!Number.isFinite(n)) return String(limit.max);
  if (n > limit.max) return String(limit.max);
  return text;
}

/** Sanitise a value that came from storage, not from the keyboard. */
export function normalizeNumberText(value: unknown, limit: NumberLimit, fallback = ""): string {
  const text =
    typeof value === "number"
      ? Number.isFinite(value)
        ? String(value)
        : ""
      : typeof value === "string"
        ? value.trim()
        : "";
  if (text === "") return fallback;
  if (!/^\d*\.?\d*$/.test(text)) return fallback;
  return clampNumberText(text, limit) || fallback;
}
