/**
 * Parse the shared PITC DISCO bill response into the values the app displays.
 *
 * The API returns what the paper bill prints, including its oddities: amounts as strings ("6263/1",
 * "39705 CR"), numbers that are sometimes null, 12 months of history, and charge lines that only make
 * sense if you know the provider's vocabulary. This file parses defensively and never throws on a missing field:
 * a bill with gaps still renders, it just shows less.
 */
import type { BILL_DEFAULTS } from "./tariff";
import {
  fetchProviderBill,
  lookupKindFor,
  BillFetchError,
  type BillLookupKind,
  type BillStage,
  type ProviderBillPayload,
} from "./bill/provider";
import { BILL_PROVIDERS, isBillProvider, providerLabel, type BillProvider } from "./bill/providers";

export { BILL_PROVIDERS, isBillProvider, lookupKindFor, providerLabel };
export type { BillLookupKind, BillProvider };

/* ------------------------------------------------------------------------------------------------
 * Raw API shapes (only the parts we read; every field may be absent)
 * ---------------------------------------------------------------------------------------------- */

type Amount = { amount?: number | null; amount_text?: string | null; percentage?: string | null };
type Dict<T = unknown> = Record<string, T>;

export type RawBill = {
  reference_number?: string;
  consumer_id?: string;
  name?: string;
  address?: string;
  sub_division?: string | null;
  transformer?: string | null;
  feeder?: string | null;
  division?: { name?: string | null; code?: string | null };
  category?: string;
  meter_status?: string | null;
  tariff?: {
    category?: string | null;
    code?: string | null;
    sanctioned_load_kw?: number | string | null;
  };
  connection_date?: string | null;
  old_reference_number?: string | null;
  ntn?: string | null;
  strn?: string | null;
  current_mdi?: string | null;
  meter?: Dict;
  charges_breakdown?: Dict<Amount>;
  charges_detail?: {
    energy?: Dict;
    taxes?: Dict;
    fpa?: Dict;
    energy_total?: number | null;
    taxes_total?: number | null;
    fpa_total?: number | null;
  };
  rate_calculation?: string[];
  dates?: { bill_month?: string; reading_date?: string; issue_date?: string; due_date?: string };
  payable?: {
    within_due_date?: Amount;
    after_due_date?: {
      period?: string | null;
      amount?: number | null;
      late_payment_surcharge?: number | null;
    }[];
  };
  bill_history?: {
    month?: string;
    status?: string | null;
    units?: number | null;
    bill?: number | null;
    payment?: number | null;
  }[];
  raast_qr_payload?: string | null;
  subsidy_check_url?: string | null;
  barcode_caption?: string | null;
  bill_text?: string;
};

/* ------------------------------------------------------------------------------------------------
 * Clean model the UI renders
 * ---------------------------------------------------------------------------------------------- */

export type PartKey = "energy" | "fixed" | "adjust" | "tax" | "fpa";
export type ChargePart = { key: PartKey; label: string; amount: number };
export type PayStatus = "paid" | "part" | "unpaid" | "none";
export type HistoryMonth = {
  month: string;
  short: string;
  units: number | null;
  bill: number | null;
  payment: number | null;
  status: PayStatus;
};

export type CalcPrefill = Partial<typeof BILL_DEFAULTS> & { mode: "flat"; arrearsCredit: boolean };

export type BillView = {
  fetchedAt: string;
  cached: boolean;
  company: BillProvider;
  /** More than one meter came back for this ID; we show the first. */
  meterCount: number;
  consumerId: string;
  referenceNo: string;
  name: string;
  address: string;
  division: string;
  subDivision: string;
  tariff: string;
  category: string;
  loadKw: number | null;
  meterNo: string;
  month: string;
  readingDate: string;
  issueDate: string;
  dueDate: string;
  /** YYYY-MM-DD, or null if the printed date could not be read. */
  dueISO: string | null;
  units: {
    used: number | null;
    previous: number | null;
    present: number | null;
    multiplier: number | null;
  };
  rateLines: { rate: number; units: number }[];
  money: {
    /** This month's bill, as printed ("Current Bill"). */
    current: number;
    /** Fuel price adjustment: billed on top of the current bill. */
    fpa: number;
    /** Earlier balance. Positive = unpaid, negative = credit in your favour. */
    arrears: number;
    installment: number;
    adjustments: number;
    credits: number;
    /** What to pay by the due date. At or below zero means nothing is due. */
    total: number;
    subsidy: number;
    grossElectricity: number | null;
  };
  /** Do the printed pieces add up to the printed total (within Rs 1)? */
  reconciles: boolean;
  parts: ChargePart[];
  late: { period: string; amount: number; surcharge: number }[];
  history: HistoryMonth[];
  /** Calculator fields from itemized charges or printed rates, or null when those details are unavailable. */
  calculator: CalcPrefill | null;
};

/* ------------------------------------------------------------------------------------------------
 * Parsing helpers
 * ---------------------------------------------------------------------------------------------- */

/**
 * '10,774' -> 10774, '6263/1' -> 6263, '39705 CR' -> -39705, '-2786' -> -2786, '' -> null.
 * "CR" means credit, so it flips the sign: a credit is money in your favour.
 */
export function parseAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v && typeof v === "object") {
    const a = v as Amount;
    if (typeof a.amount === "number" && Number.isFinite(a.amount)) {
      const credit = typeof a.amount_text === "string" && /\bCR\b/i.test(a.amount_text);
      return credit && a.amount > 0 ? -a.amount : a.amount;
    }
    return parseAmount(a.amount_text);
  }
  if (typeof v !== "string") return null;
  const t = v.replace(/,/g, "").trim();
  const m = t.match(/^(-|\u2212)?\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[2]!);
  // A pasted run of hundreds of digits parses to Infinity, which would render as "Rs ∞".
  if (!Number.isFinite(n)) return null;
  const credit = Boolean(m[1]) || /\bCR\b/i.test(t);
  return credit ? -n : n;
}

const numOr = (v: unknown, d = 0): number => {
  const n = parseAmount(v);
  return n === null ? d : n;
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** '03 DEC 26' / 'Till 07-DEC-26' -> '2026-12-03'. */
export function parseBillDate(s: string | undefined | null): string | null {
  const m = (s ?? "").match(/(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z]*[\s-]+(\d{2,4})/);
  if (!m) return null;
  const mi = MONTHS.indexOf(m[2]!.toUpperCase());
  if (mi < 0) return null;
  const y = m[3]!.length === 2 ? 2000 + parseInt(m[3]!, 10) : parseInt(m[3]!, 10);
  return `${y}-${String(mi + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

/** Whole days from `a` to `b` (both YYYY-MM-DD). Positive when b is later. */
export function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb!, mb! - 1, db!) - Date.UTC(ya!, ma! - 1, da!)) / 86400000);
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s,/(-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());

function historyStatus(bill: number | null, payment: number | null): PayStatus {
  if (bill === null || bill <= 0) return "none";
  if (payment === null) return "none";
  if (payment >= bill - 1) return "paid";
  return payment > 0 ? "part" : "unpaid";
}

function parseHistory(h: RawBill["bill_history"]): HistoryMonth[] {
  return (h ?? []).flatMap((r) => {
    const m = (r.month ?? "").match(/^([A-Za-z]{3})\s*'?(\d{2})$/);
    if (!m) return [];
    const bill = parseAmount(r.bill);
    const payment = parseAmount(r.payment);
    return [
      {
        month: `${titleCase(m[1]!)} ${m[2]}`,
        short: titleCase(m[1]!),
        units: parseAmount(r.units),
        bill,
        payment,
        status: historyStatus(bill, payment),
      },
    ];
  });
}

/** '22.4400 X 97' -> { rate: 22.44, units: 97 }. */
function parseRateLines(lines: string[] | undefined) {
  return (lines ?? []).flatMap((l) => {
    const m = l.match(/^\s*([\d.]+)\s*[Xx]\s*([\d.]+)\s*$/);
    return m ? [{ rate: parseFloat(m[1]!), units: parseFloat(m[2]!) }] : [];
  });
}

/* ------------------------------------------------------------------------------------------------
 * Normalise
 * ---------------------------------------------------------------------------------------------- */

export function normalizeBill(
  raw: RawBill,
  meta: {
    fetchedAt?: string;
    cached?: boolean;
    meterCount?: number;
    company?: BillProvider;
  } = {},
): BillView {
  const cb = raw.charges_breakdown ?? {};
  const det = raw.charges_detail ?? {};
  const energy = det.energy ?? {};
  const taxes = det.taxes ?? {};

  const current = numOr(cb["Current Bill"]);
  const fpaTotal = parseAmount(cb["Total FPA"]) ?? numOr(det.fpa_total);
  const arrears = numOr(cb["Arrears"]);
  const installment = numOr(cb["Installment"]);
  const adjustments = numOr(cb["Adjustments"]);
  const credits = Math.abs(numOr(cb["W.E Credit"])) + Math.abs(numOr(cb["Lock Open Credit"]));
  const grand = parseAmount(raw.payable?.within_due_date) ?? parseAmount(cb["Grand Total"]);
  const explained = current + fpaTotal + arrears + installment + adjustments - credits;
  const total = grand ?? explained;

  const subsidy = Math.abs(numOr(cb["Subsidies"]));
  const gross = parseAmount(cb["Total Electricity Charges"]);

  const parts: ChargePart[] = [];
  const push = (key: PartKey, label: string, amount: number) => {
    if (Math.abs(amount) >= 0.5) parts.push({ key, label, amount });
  };
  if (Object.keys(energy).length || Object.keys(taxes).length) {
    push("energy", "Electricity you used", numOr(energy["variable_chrg"]));
    push(
      "fixed",
      "Fixed charges",
      numOr(energy["fixed_chrg"]) + numOr(energy["meter_rent"]) + numOr(energy["service_rent"]),
    );
    push(
      "adjust",
      "Fuel surcharge and quarterly adjustment",
      numOr(energy["fc_sur"]) + numOr(energy["qta"]),
    );
    push(
      "tax",
      "Taxes and duties",
      numOr(taxes["ed"]) + numOr(taxes["tv_fee"]) + numOr(taxes["gst"]) + numOr(taxes["itax"]),
    );
    push("fpa", "Fuel price adjustment (FPA)", fpaTotal);
  }

  const fixedCharge = numOr(energy["fixed_chrg"]);
  const loadRaw = raw.tariff?.sanctioned_load_kw;
  const loadKw =
    loadRaw === null || loadRaw === undefined || loadRaw === "" ? null : numOr(loadRaw, NaN);
  const meter = raw.meter ?? {};
  const dueDate = raw.dates?.due_date ?? "";

  return {
    fetchedAt: meta.fetchedAt ?? new Date().toISOString(),
    cached: meta.cached ?? false,
    company: meta.company ?? "fesco",
    meterCount: meta.meterCount ?? 1,
    consumerId: raw.consumer_id ?? "",
    referenceNo: raw.reference_number ?? "",
    name: raw.name ? titleCase(raw.name) : "",
    address: raw.address ? titleCase(raw.address) : "",
    division: raw.division?.name ? titleCase(raw.division.name) : "",
    subDivision: raw.sub_division ? titleCase(raw.sub_division) : "",
    tariff: [raw.tariff?.category, raw.tariff?.code].filter(Boolean).join(" · "),
    category: raw.category ?? "",
    loadKw: loadKw === null || Number.isNaN(loadKw) ? null : loadKw,
    meterNo: typeof meter["number"] === "string" ? (meter["number"] as string) : "",
    month: raw.dates?.bill_month ? titleCase(raw.dates.bill_month) : "",
    readingDate: raw.dates?.reading_date ?? "",
    issueDate: raw.dates?.issue_date ?? "",
    dueDate,
    dueISO: parseBillDate(dueDate),
    units: {
      used: parseAmount(meter["billed_units"]) ?? parseAmount(meter["units_consumed"]),
      previous: parseAmount(meter["previous_reading"]),
      present: parseAmount(meter["present_reading"]),
      multiplier: parseAmount(meter["multiplying_factor"]),
    },
    // The bill prints the fixed charge as one more "rate X qty" line ('275 X 3' = Rs/kW x kW). It is not an energy rate.
    rateLines: parseRateLines(raw.rate_calculation).filter(
      (l) =>
        l.rate > 0 &&
        l.units > 0 &&
        !(fixedCharge > 0 && Math.abs(l.rate * l.units - fixedCharge) < 0.5),
    ),
    money: {
      current,
      fpa: fpaTotal,
      arrears,
      installment,
      adjustments,
      credits,
      total,
      subsidy,
      grossElectricity: gross,
    },
    reconciles: grand === null || Math.abs(explained - grand) <= 1,
    parts,
    late: (raw.payable?.after_due_date ?? []).flatMap((l) => {
      const amount = parseAmount(l.amount);
      return amount === null
        ? []
        : [
            {
              period: titleCase(l.period ?? "").replace(/-/g, " "),
              amount,
              surcharge: numOr(l.late_payment_surcharge),
            },
          ];
    }),
    history: parseHistory(raw.bill_history),
    calculator: toCalculator(raw),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Reading the bill: status, comparisons, plain-language summary
 * ---------------------------------------------------------------------------------------------- */

export type DueState = "credit" | "overdue" | "today" | "soon" | "upcoming" | "unknown";

/** `today` is YYYY-MM-DD in the device's own timezone. */
export function dueState(b: BillView, today: string): { state: DueState; days: number | null } {
  if (b.money.total <= 0) return { state: "credit", days: null };
  if (!b.dueISO) return { state: "unknown", days: null };
  const days = daysBetween(today, b.dueISO);
  return {
    state: days < 0 ? "overdue" : days === 0 ? "today" : days <= 3 ? "soon" : "upcoming",
    days,
  };
}

/** `history` is the 12 months *before* this bill (it never includes the bill month), so compare against all of it. */
export function usageVsAverage(b: BillView): { avg: number; pct: number } | null {
  const used = b.units.used;
  if (used === null) return null;
  const past = b.history.map((h) => h.units).filter((u): u is number => u !== null && u > 0);
  if (past.length < 3) return null;
  const avg = past.reduce((a, c) => a + c, 0) / past.length;
  return { avg, pct: Math.round(((used - avg) / avg) * 100) };
}

/** This bill against the most recent month in history. */
export function vsLastMonth(
  b: BillView,
): { units: number | null; bill: number | null; month: string } | null {
  const prev = b.history[b.history.length - 1];
  if (!prev) return null;
  return {
    month: prev.month,
    units: b.units.used !== null && prev.units !== null ? b.units.used - prev.units : null,
    bill: prev.bill !== null ? b.money.current - prev.bill : null,
  };
}

const rsText = (n: number) => "Rs " + Math.round(Math.abs(n)).toLocaleString("en-PK");

/** "03 Dec", from "03 DEC 26". */
export const shortDue = (b: BillView) => {
  const m = b.dueDate.match(/^\s*(\d{1,2})\s+([A-Za-z]{3})/);
  return m ? `${m[1]} ${titleCase(m[2]!)}` : b.dueDate;
};

/** A few plain sentences, built from the numbers only. No guessing about causes. */
export function summarize(b: BillView, today: string): string[] {
  const out: string[] = [];
  const { money } = b;
  const used = b.units.used;
  const vs = usageVsAverage(b);
  const month = b.month ? ` in ${titleCase(b.month)}` : "";
  if (used !== null) {
    const cmp =
      vs && Math.abs(vs.pct) >= 5
        ? `, ${Math.abs(vs.pct)}% ${vs.pct > 0 ? "more" : "less"} than your usual`
        : "";
    out.push(`You used ${Math.round(used).toLocaleString("en-PK")} units${month}${cmp}.`);
  }
  if (money.current > 0) out.push(`This month's bill comes to ${rsText(money.current)}.`);
  else if (money.current < 0)
    out.push(`This month's bill is a credit of ${rsText(money.current)}.`);

  const extras: string[] = [];
  if (money.fpa > 0) extras.push(`${rsText(money.fpa)} fuel adjustment`);
  if (money.arrears > 0) extras.push(`${rsText(money.arrears)} unpaid from earlier bills`);
  if (money.installment > 0) extras.push(`${rsText(money.installment)} instalment`);

  if (money.total <= 0) {
    out.push(`Nothing is due. ${rsText(money.total)} credit carries forward to your next bill.`);
  } else {
    if (extras.length)
      out.push(`Adding ${extras.join(" and ")}, the total to pay is ${rsText(money.total)}.`);
    const d = dueState(b, today);
    if (d.state === "overdue")
      out.push(
        `It was due on ${shortDue(b)}, ${Math.abs(d.days!)} ${Math.abs(d.days!) === 1 ? "day" : "days"} ago. A late payment surcharge now applies.`,
      );
    else if (d.state === "today") out.push(`It is due today.`);
    else if (d.state === "soon" || d.state === "upcoming")
      out.push(
        `Pay by ${shortDue(b)} (${d.days} ${d.days === 1 ? "day" : "days"} from now) to avoid the late payment surcharge.`,
      );
  }
  return out;
}

/** Plain-text version for sharing (WhatsApp, SMS). Leaves out name and address on purpose. */
export function shareText(b: BillView): string {
  const total =
    b.money.total <= 0
      ? `Credit ${rsText(b.money.total)}, nothing to pay`
      : `Pay ${rsText(b.money.total)} by ${shortDue(b)}`;
  const units = b.units.used !== null ? `${Math.round(b.units.used)} units, ` : "";
  return `${providerLabel(b.company)} bill ${titleCase(b.month)}: ${total}. ${units}this month's bill ${rsText(b.money.current)}. Reference ${b.referenceNo}.`;
}

/* ------------------------------------------------------------------------------------------------
 * Plain-language glossary for the line items
 * ---------------------------------------------------------------------------------------------- */

export const PART_HELP: Record<PartKey, string> = {
  energy:
    "The cost of the units you used, at your tariff rate. This is the part you control by using less.",
  fixed:
    "A monthly charge based on your sanctioned load (the kW your connection is approved for). You pay it even if you use no electricity.",
  adjust:
    "Two small per-unit add-ons: the financing cost (F.C.) surcharge and the quarterly tariff adjustment (QTA). Both are set by the regulator.",
  tax: "Electricity duty, GST, the TV fee and any income tax. Calculated on top of the charges above.",
  fpa: "Fuel price adjustment. A correction for what fuel actually cost versus what was assumed in your rate. The provider bills it on top of the current bill, which is why it is listed separately.",
};

/* ------------------------------------------------------------------------------------------------
 * Hand off to the calculator
 * ---------------------------------------------------------------------------------------------- */

const r4 = (n: number) => String(Math.round(n * 10000) / 10000);

/**
 * Calculator fields that reproduce this bill's charges, so "what if I use more" starts from the real rates.
 * Returns null when the bill has no units or usable energy charges/rate lines.
 */
export function toCalculator(raw: RawBill): CalcPrefill | null {
  const det = raw.charges_detail;
  const meter = raw.meter ?? {};
  const units = parseAmount(meter["billed_units"]) ?? parseAmount(meter["units_consumed"]);
  if (!units || units <= 0) return null;
  const e = det?.energy ?? {};
  const t = det?.taxes ?? {};
  const variable = numOr(e["variable_chrg"]);
  const loadRaw = raw.tariff?.sanctioned_load_kw;
  const load = loadRaw === null || loadRaw === undefined ? 0 : numOr(loadRaw);
  const fixedAmount = numOr(e["fixed_chrg"]);
  const arrears = numOr(raw.charges_breakdown?.["Arrears"]);
  const fallbackRate =
    variable > 0
      ? null
      : rateLinePrefill(units, parseRateLines(raw.rate_calculation), load, fixedAmount, arrears);
  const rate = variable > 0 ? variable / units : numOr(fallbackRate?.rate);
  if (rate <= 0) return null;
  const fixed = numOr(e["fixed_chrg"]) + numOr(e["meter_rent"]) + numOr(e["service_rent"]);
  // CCMS names the tax on FPA "itax"; the printed PITC page uses "it". The
  // calculator charges it as a flat rupee amount, like any other income tax.
  const fpaIncomeTax = numOr(det?.fpa?.["itax"]) || numOr(det?.fpa?.["it"]);
  return {
    mode: "flat",
    units: r4(units),
    rate: r4(rate),
    fpa: r4(numOr(det?.fpa?.["fpa_energy"]) / units),
    surcharge: r4(numOr(e["fc_sur"]) / units),
    qta: r4(numOr(e["qta"]) / units),
    load: r4(load),
    fixedPerKw: load > 0 ? r4(fixed / load) : r4(fixed),
    other: r4(numOr(t["tv_fee"])),
    incomeTax: r4(numOr(t["itax"]) + fpaIncomeTax),
    arrears: r4(Math.abs(arrears)),
    arrearsCredit: arrears < 0,
  };
}

function rateLinePrefill(
  units: number,
  lines: { rate: number; units: number }[],
  load: number,
  fixedAmount: number,
  arrears = 0,
): CalcPrefill | null {
  const energyLines = lines.filter(
    (line) =>
      !(fixedAmount > 0 && Math.abs(line.rate * line.units - fixedAmount) < 0.5) &&
      !(load > 0 && line.units !== units && Math.abs(line.units - load) < 0.01),
  );
  const lineUnits = energyLines.reduce((sum, line) => sum + line.units, 0);
  if (!energyLines.length || Math.abs(lineUnits - units) > 0.5) return null;

  const energyAmount = energyLines.reduce((sum, line) => sum + line.rate * line.units, 0);
  return {
    mode: "flat",
    units: r4(units),
    rate: r4(energyAmount / units),
    fpa: "0",
    surcharge: "0",
    qta: "0",
    load: "0",
    fixedPerKw: "0",
    other: "0",
    incomeTax: "0",
    arrears: r4(Math.abs(arrears)),
    arrearsCredit: arrears < 0,
  };
}

/** Rebuild a basic hand-off for bills saved before printed-rate fallback was available. */
export function toCalculatorFromView(view: BillView): CalcPrefill | null {
  const units = view.units.used;
  if (!units || units <= 0) return null;
  return rateLinePrefill(units, view.rateLines, view.loadKw ?? 0, 0, view.money.arrears);
}

/* ------------------------------------------------------------------------------------------------
 * Fetch client
 * ---------------------------------------------------------------------------------------------- */

export type BillErrorKind =
  "invalid" | "notfound" | "blocked" | "upstream" | "network" | "timeout" | "cancelled";

export class BillError extends Error {
  kind: BillErrorKind;
  constructor(kind: BillErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = "BillError";
  }
}

/**
 * Provider errors and UI errors are separate classes so the low-level fetchers
 * can be used without React. Both carry the same `kind`, so map one to the other
 * before showing copy — otherwise a rejected CAPTCHA looks like an outage.
 */
export function asBillError(error: unknown): BillError {
  if (error instanceof BillError) return error;
  if (error instanceof BillFetchError) return new BillError(error.kind, error.message);
  return new BillError("upstream", error instanceof Error ? error.message : String(error));
}

/** Plain-English message for each failure; the raw server message is never shown to people. */
export const ERROR_COPY: Record<BillErrorKind, { title: string; body: string; retry: boolean }> = {
  invalid: {
    title: "That number doesn't look right",
    body: "Enter the 14-digit reference number printed on your bill.",
    retry: false,
  },
  notfound: {
    title: "No current bill found",
    body: "Check the number. If it's right, your bill for this month may not be issued yet.",
    retry: true,
  },
  blocked: {
    title: "The provider's security check didn't pass",
    body: "This sometimes happens. Wait a moment and try again.",
    retry: true,
  },
  upstream: {
    title: "The provider's bill site isn't responding",
    body: "The bill website is down or slow right now. Try again in a few minutes.",
    retry: true,
  },
  network: {
    title: "Can't reach bill lookup",
    body: "Check your connection and try again.",
    retry: true,
  },
  timeout: {
    title: "That took too long",
    body: "The provider's site is slow right now. Try again in a minute.",
    retry: true,
  },
  cancelled: { title: "Cancelled", body: "", retry: true },
};

/** Bill lookup uses the 14-digit reference number printed on the bill. */
export const isValidReferenceNumber = (s: string) => /^\d{14}$/.test(s.replace(/\D/g, ""));
export const isValidConsumerId = isValidReferenceNumber;
export const isValidBillNumber = isValidReferenceNumber;

export type BillFetchResult = { view: BillView; billHtml: string | null };

export type FetchBillClientOptions = {
  signal?: AbortSignal;
  provider?: BillProvider;
  timeoutMs?: number;
  /** Lookup kind (reference number). */
  lookup?: BillLookupKind;
  /** Real stages reported by the on-device fetcher. */
  onStage?: (stage: BillStage) => void;
};

/**
 * Fetches the provider bill directly from the phone and keeps the original
 * markup in memory only. Nothing is sent to an app server.
 */
export async function fetchBillWithDocument(
  number: string,
  opts: FetchBillClientOptions = {},
): Promise<BillFetchResult> {
  if (!isValidBillNumber(number)) throw new BillError("invalid", ERROR_COPY.invalid.body);

  const lookup = opts.lookup ?? lookupKindFor(number);
  const provider = opts.provider ?? "fesco";
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, opts.timeoutMs ?? 180_000);
  const onAbort = () => ctl.abort();
  opts.signal?.addEventListener("abort", onAbort);
  if (opts.signal?.aborted) ctl.abort();

  try {
    let json: ProviderBillPayload;
    try {
      json = await fetchProviderBill({
        company: provider,
        referenceNo: number,
        lookup: "reference",
        includeHtml: false,
        signal: ctl.signal,
        ...(opts.onStage ? { onStage: opts.onStage } : {}),
      });
    } catch (error) {
      if (timedOut) throw new BillError("timeout", ERROR_COPY.timeout.body);
      if (opts.signal?.aborted) throw new BillError("cancelled", "");
      if (error instanceof BillFetchError) {
        if (error.kind === "cancelled") throw new BillError("cancelled", "");
        throw new BillError(error.kind, error.message);
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new BillError("cancelled", "");
      }
      throw new BillError("network", ERROR_COPY.network.body);
    }

    const bills = json.bills?.length ? json.bills : json.bill ? [json.bill] : [];
    const first = bills[0];
    if (!first) throw new BillError("notfound", ERROR_COPY.notfound.body);
    return {
      view: normalizeBill(first, {
        fetchedAt: json.fetched_at,
        cached: json.cached === true,
        meterCount: bills.length,
        company: json.company ?? provider,
      }),
      billHtml: typeof json.bill_html === "string" && json.bill_html ? json.bill_html : null,
    };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchBill(
  number: string,
  opts: FetchBillClientOptions = {},
): Promise<BillView> {
  return (await fetchBillWithDocument(number, opts)).view;
}
