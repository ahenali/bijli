/**
 * Storage is user-writable. A stale or hand-edited localStorage entry must never be able to
 * crash a screen, so everything is re-shaped into the model the UI expects before it is used.
 */
import type { BillMode } from "./calc";
import type { BillView } from "./fesco";
import { isBillProvider } from "./bill/providers";
import {
  BILL_LIMITS,
  DEVICE_LIMITS,
  METER_LIMIT,
  normalizeNumberText,
  type BillNumberField,
} from "./limits";
import { HISTORY_MAX, SPLIT_MAX, SPLIT_MIN } from "./tariff";
import {
  initialBill,
  type Appliance,
  type BillState,
  type HistoryEntry,
  type MeterState,
} from "@/components/bijli/types";
import type { SavedBill } from "@/components/bijli/MyBillScreen";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const isoDate = (v: unknown): string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
  return Number.isFinite(Date.parse(v)) ? v : "";
};
const mode = (v: unknown): BillMode | undefined =>
  v === "flat" || v === "slab" || v === "net" ? v : undefined;

export function sanitizeBill(value: unknown): BillState {
  if (!isObj(value)) return initialBill;
  const out: BillState = { ...initialBill };
  for (const key of Object.keys(BILL_LIMITS) as BillNumberField[]) {
    out[key] = normalizeNumberText(value[key], BILL_LIMITS[key], initialBill[key]);
  }
  out.mode = mode(value["mode"]) ?? "flat";
  out.consumer = value["consumer"] === "protected" ? "protected" : "regular";
  out.wholeAtSlab = value["wholeAtSlab"] !== false;
  out.arrearsCredit = value["arrearsCredit"] === true;
  const split = value["split"];
  out.split = finite(split)
    ? Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(split)))
    : initialBill.split;
  return out;
}

export function sanitizeMeter(value: unknown): MeterState {
  if (!isObj(value)) return { last: "", today: "", lastDate: "", todayDate: "" };
  return {
    last: normalizeNumberText(value["last"], METER_LIMIT),
    today: normalizeNumberText(value["today"], METER_LIMIT),
    lastDate: isoDate(value["lastDate"]),
    todayDate: isoDate(value["todayDate"]),
  };
}

export function sanitizeDevices(value: unknown): Appliance[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      if (!isObj(item)) return [];
      const id = text(item["id"], 100);
      const name = text(item["name"], 60).trim();
      if (!id || !name) return [];
      return [
        {
          id,
          name,
          watts: normalizeNumberText(item["watts"], DEVICE_LIMITS.watts, "0"),
          hours: normalizeNumberText(item["hours"], DEVICE_LIMITS.hours, "0"),
        },
      ];
    })
    .slice(0, 100);
}

export function sanitizeHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      if (!isObj(item)) return [];
      const id = text(item["id"], 100);
      const rawDate = item["date"];
      const date =
        typeof rawDate === "string" && Number.isFinite(Date.parse(rawDate)) ? rawDate : "";
      if (!id || !date) return [];
      const entryMode = mode(item["mode"]);
      const rawSnapshot = item["snapshot"];
      const snapshot = isObj(rawSnapshot) ? sanitizeBill(rawSnapshot) : undefined;
      const units = item["units"];
      const rate = item["rate"];
      const total = item["total"];
      return [
        {
          id,
          date,
          units: finite(units) ? Math.min(1e9, Math.max(0, units)) : 0,
          rate: finite(rate) ? Math.min(1e7, Math.max(0, rate)) : 0,
          total: finite(total) ? Math.min(1e12, Math.max(0, total)) : 0,
          ...(entryMode ? { mode: entryMode } : {}),
          ...(snapshot ? { snapshot } : {}),
        },
      ];
    })
    .slice(0, HISTORY_MAX);
}

const MAX_BILL_HTML = 2_000_000;

function isBillView(value: unknown): value is BillView {
  if (!isObj(value)) return false;
  const money = value["money"];
  const units = value["units"];
  if (!isObj(money) || !isObj(units)) return false;
  const moneyKeys = [
    "current",
    "fpa",
    "arrears",
    "installment",
    "adjustments",
    "credits",
    "total",
    "subsidy",
  ] as const;
  if (!moneyKeys.every((key) => finite(money[key]))) return false;
  if (money["grossElectricity"] !== null && !finite(money["grossElectricity"])) return false;
  if (
    !(["used", "previous", "present", "multiplier"] as const).every(
      (key) => units[key] === null || finite(units[key]),
    )
  )
    return false;

  const company = value["company"];
  if (typeof company !== "string" || !isBillProvider(company)) return false;
  if (typeof value["cached"] !== "boolean" || typeof value["reconciles"] !== "boolean") {
    return false;
  }
  if (!finite(value["meterCount"])) return false;
  if (value["loadKw"] !== null && !finite(value["loadKw"])) return false;
  if (value["dueISO"] !== null && typeof value["dueISO"] !== "string") return false;

  const strings = [
    "fetchedAt",
    "consumerId",
    "referenceNo",
    "name",
    "address",
    "division",
    "subDivision",
    "tariff",
    "category",
    "meterNo",
    "month",
    "readingDate",
    "issueDate",
    "dueDate",
  ] as const;
  if (!strings.every((key) => typeof value[key] === "string")) return false;

  const parts = value["parts"];
  if (
    !Array.isArray(parts) ||
    !parts.every(
      (p) =>
        isObj(p) &&
        typeof p["key"] === "string" &&
        typeof p["label"] === "string" &&
        finite(p["amount"]),
    )
  )
    return false;
  const late = value["late"];
  if (
    !Array.isArray(late) ||
    !late.every(
      (l) =>
        isObj(l) &&
        typeof l["period"] === "string" &&
        finite(l["amount"]) &&
        finite(l["surcharge"]),
    )
  )
    return false;
  const history = value["history"];
  if (
    !Array.isArray(history) ||
    !history.every(
      (h) =>
        isObj(h) &&
        typeof h["month"] === "string" &&
        typeof h["short"] === "string" &&
        (h["units"] === null || finite(h["units"])) &&
        (h["bill"] === null || finite(h["bill"])) &&
        (h["payment"] === null || finite(h["payment"])) &&
        typeof h["status"] === "string",
    )
  )
    return false;
  const rateLines = value["rateLines"];
  if (
    !Array.isArray(rateLines) ||
    !rateLines.every((l) => isObj(l) && finite(l["rate"]) && finite(l["units"]))
  )
    return false;
  if (value["calculator"] !== null && !isObj(value["calculator"])) return false;
  return true;
}

export function sanitizeSavedBill(value: unknown): SavedBill {
  if (!isObj(value)) return { id: "", provider: "fesco", view: null, html: null };
  const provider = value["provider"];
  const html = value["html"];
  const view = value["view"];
  return {
    id: text(value["id"], 20).replace(/\D/g, "").slice(0, 14),
    provider: typeof provider === "string" && isBillProvider(provider) ? provider : "fesco",
    view: isBillView(view) ? view : null,
    html: typeof html === "string" && html.length <= MAX_BILL_HTML ? html : null,
  };
}
